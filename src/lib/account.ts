// Account lifecycle: signup, password authentication, email verification,
// password reset, password change, data export and deletion.

import { execute, query, queryOne, withTransaction } from '@/lib/db';
import { ApiError } from '@/lib/http';
import { appUrl, requireEmailVerification } from '@/lib/env';
import { checkPasswordStrength, dummyPasswordHash, hashPassword, verifyPassword } from '@/lib/auth/password';
import { createSession, destroyAllSessions, type SessionUser } from '@/lib/auth/session';
import { accountDeletedTemplate, resetPasswordTemplate, sendEmail, verifyEmailTemplate, welcomeTemplate, auditCompleteTemplate } from '@/lib/email';
import { effectivePlan, type RawSubscription } from '@/lib/usage';
import { randomToken, sha256Hex } from '@/lib/utils/crypto';

export type AuthTokenKind = 'verify_email' | 'reset_password';

interface UserRow {
  id: string;
  email: string;
  name: string;
  password_hash: string | null;
  email_verified_at: string | Date | null;
  google_sub: string | null;
  created_at: string | Date;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function toIso(value: unknown): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function toSessionUser(row: UserRow): SessionUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name ?? '',
    email_verified_at: toIso(row.email_verified_at),
    has_password: Boolean(row.password_hash),
    google_linked: Boolean(row.google_sub),
    created_at: toIso(row.created_at) ?? new Date().toISOString(),
  };
}

export async function findUserByEmail(email: string): Promise<UserRow | null> {
  return queryOne<UserRow>(
    `select id, email, name, password_hash, email_verified_at, google_sub, created_at
       from users where lower(email) = $1`,
    [normalizeEmail(email)],
  );
}

export async function findUserById(id: string): Promise<UserRow | null> {
  return queryOne<UserRow>(
    `select id, email, name, password_hash, email_verified_at, google_sub, created_at from users where id = $1`,
    [id],
  );
}

async function recordAuthEvent(userId: string | null, name: string, props: Record<string, unknown> = {}): Promise<void> {
  try {
    await execute(`insert into product_events (user_id, name, props) values ($1, $2, $3::jsonb)`, [userId, name, JSON.stringify(props)]);
  } catch {
    // analytics must never block authentication
  }
}

// ── Tokens ───────────────────────────────────────────────────────────────────

export async function createAuthToken(userId: string, kind: AuthTokenKind, ttlMinutes: number): Promise<string> {
  const token = randomToken(32);
  await withTransaction(async (client) => {
    await client.query(
      `update auth_tokens set used_at = now() where user_id = $1 and kind = $2 and used_at is null`,
      [userId, kind],
    );
    await client.query(
      `insert into auth_tokens (user_id, kind, token_hash, expires_at)
       values ($1, $2, $3, now() + ($4 || ' minutes')::interval)`,
      [userId, kind, sha256Hex(token), String(ttlMinutes)],
    );
  });
  return token;
}

export async function sendVerificationEmail(user: { id: string; email: string; name: string }): Promise<string> {
  const token = await createAuthToken(user.id, 'verify_email', 24 * 60);
  const url = `${appUrl()}/verify?token=${encodeURIComponent(token)}`;
  const tpl = verifyEmailTemplate(user.name, url);
  await sendEmail({ to: user.email, ...tpl, kind: 'verify_email', userId: user.id });
  return token;
}

export async function requestPasswordReset(email: string): Promise<void> {
  const user = await findUserByEmail(email);
  if (!user) return; // never reveal whether an account exists
  const token = await createAuthToken(user.id, 'reset_password', 60);
  const url = `${appUrl()}/reset?token=${encodeURIComponent(token)}`;
  const tpl = resetPasswordTemplate(user.name, url);
  await sendEmail({ to: user.email, ...tpl, kind: 'reset_password', userId: user.id });
}

// ── Signup / login ───────────────────────────────────────────────────────────

export interface SignupInput {
  email: string;
  name: string;
  password: string;
}

export interface AuthResult {
  user: SessionUser;
  token: string;
  expiresAt: Date;
  requiresVerification: boolean;
}

export async function signupAccount(
  input: SignupInput,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<AuthResult> {
  const email = normalizeEmail(input.email);
  const name = input.name.trim().replace(/\s+/g, ' ').slice(0, 120);
  const strength = checkPasswordStrength(input.password, email);
  if (!strength.ok) throw new ApiError(400, 'WEAK_PASSWORD', strength.message ?? 'Choose a stronger password.');

  const existing = await queryOne<{ id: string }>(`select id from users where lower(email) = $1`, [email]);
  if (existing) {
    throw new ApiError(409, 'EMAIL_IN_USE', 'An account with this email already exists. Sign in instead.');
  }
  const passwordHash = await hashPassword(input.password);
  const verifyRequired = requireEmailVerification();
  const row = await queryOne<UserRow>(
    `insert into users (email, name, password_hash, email_verified_at)
     values ($1, $2, $3, case when $4 then null else now() end)
     returning id, email, name, password_hash, email_verified_at, google_sub, created_at`,
    [email, name || email.split('@')[0] || 'Founder', passwordHash, verifyRequired],
  );
  const user = row!;
  const session = await createSession(user.id, meta);
  await recordAuthEvent(user.id, 'user_signed_up', { method: 'password' });

  if (verifyRequired) {
    await sendVerificationEmail(user);
  } else {
    const tpl = welcomeTemplate(user.name);
    await sendEmail({ to: user.email, ...tpl, kind: 'welcome', userId: user.id });
  }

  return {
    user: toSessionUser(user),
    token: session.token,
    expiresAt: session.expiresAt,
    requiresVerification: verifyRequired && !user.email_verified_at,
  };
}

export interface LoginResult {
  user: SessionUser;
  token: string;
  expiresAt: Date;
  requiresVerification: boolean;
}

export async function authenticateWithPassword(
  emailRaw: string,
  password: string,
  meta: { ip?: string | null; userAgent?: string | null } = {},
): Promise<LoginResult | null> {
  const email = normalizeEmail(emailRaw);
  const user = await findUserByEmail(email);
  // Always spend one scrypt derivation so unknown emails take similar time.
  const stored = user?.password_hash ?? dummyPasswordHash();
  const ok = await verifyPassword(password, stored);
  if (!user || !user.password_hash || !ok) return null;
  const session = await createSession(user.id, meta);
  await recordAuthEvent(user.id, 'user_logged_in', { method: 'password' });
  return {
    user: toSessionUser(user),
    token: session.token,
    expiresAt: session.expiresAt,
    requiresVerification: requireEmailVerification() && !user.email_verified_at,
  };
}

// ── Email verification ───────────────────────────────────────────────────────

export async function verifyEmailWithToken(rawToken: string): Promise<{ alreadyVerified: boolean }> {
  return withTransaction(async (client) => {
    const res = await client.query(
      `select t.id, t.user_id, t.used_at, t.expires_at, u.email_verified_at
         from auth_tokens t join users u on u.id = t.user_id
        where t.token_hash = $1 and t.kind = 'verify_email'
        for update of t`,
      [sha256Hex(rawToken.trim())],
    );
    const row = res.rows[0];
    if (!row) throw new ApiError(400, 'INVALID_TOKEN', 'This verification link is invalid or has already been used.');
    if (row.used_at) throw new ApiError(400, 'INVALID_TOKEN', 'This verification link has already been used.');
    if (new Date(row.expires_at).getTime() < Date.now()) {
      throw new ApiError(400, 'EXPIRED_TOKEN', 'This verification link has expired. Request a new one.');
    }
    const alreadyVerified = Boolean(row.email_verified_at);
    await client.query(`update auth_tokens set used_at = now() where id = $1`, [row.id]);
    if (!alreadyVerified) {
      await client.query(`update users set email_verified_at = now() where id = $1`, [row.user_id]);
    }
    return { alreadyVerified };
  });
}

export async function resendVerificationFor(emailRaw: string): Promise<void> {
  const user = await findUserByEmail(emailRaw);
  if (!user || user.email_verified_at) return;
  await sendVerificationEmail(user);
}

// ── Password reset / change ──────────────────────────────────────────────────

export async function resetPasswordWithToken(rawToken: string, newPassword: string): Promise<{ email: string }> {
  const tokenHash = sha256Hex(rawToken.trim());
  return withTransaction(async (client) => {
    const res = await client.query(
      `select t.id, t.user_id, t.used_at, t.expires_at, u.email
         from auth_tokens t join users u on u.id = t.user_id
        where t.token_hash = $1 and t.kind = 'reset_password'
        for update of t`,
      [tokenHash],
    );
    const row = res.rows[0];
    if (!row) throw new ApiError(400, 'INVALID_TOKEN', 'This reset link is invalid or has already been used.');
    if (row.used_at) throw new ApiError(400, 'INVALID_TOKEN', 'This reset link has already been used.');
    if (new Date(row.expires_at).getTime() < Date.now()) {
      throw new ApiError(400, 'EXPIRED_TOKEN', 'This reset link has expired. Request a new one.');
    }
    const strength = checkPasswordStrength(newPassword, row.email);
    if (!strength.ok) throw new ApiError(400, 'WEAK_PASSWORD', strength.message ?? 'Choose a stronger password.');
    const hash = await hashPassword(newPassword);
    await client.query(`update users set password_hash = $2, updated_at = now() where id = $1`, [row.user_id, hash]);
    await client.query(`update auth_tokens set used_at = now() where user_id = $1 and kind = 'reset_password' and used_at is null`, [row.user_id]);
    // Any session created before the reset is no longer trustworthy.
    await client.query(`delete from sessions where user_id = $1`, [row.user_id]);
    await client.query(`insert into product_events (user_id, name, props) values ($1, 'password_reset', '{}'::jsonb)`, [row.user_id]);
    return { email: row.email as string };
  });
}

export async function changePassword(
  userId: string,
  currentPassword: string | null,
  newPassword: string,
  keepSessionId?: string | null,
): Promise<void> {
  const user = await findUserById(userId);
  if (!user) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  if (user.password_hash) {
    const ok = await verifyPassword(currentPassword ?? '', user.password_hash);
    if (!ok) throw new ApiError(400, 'INVALID_PASSWORD', 'Your current password is incorrect.');
  }
  const strength = checkPasswordStrength(newPassword, user.email);
  if (!strength.ok) throw new ApiError(400, 'WEAK_PASSWORD', strength.message ?? 'Choose a stronger password.');
  const hash = await hashPassword(newPassword);
  await execute(`update users set password_hash = $2, updated_at = now() where id = $1`, [user.id, hash]);
  await destroyAllSessions(userId, keepSessionId);
  await recordAuthEvent(userId, 'password_changed');
}

// ── Account overview, export, deletion ───────────────────────────────────────

export interface AccountOverview {
  user: SessionUser;
  subscription: {
    plan: string;
    status: string;
    billing_provider: string | null;
    current_period_end: string | null;
    cancel_at_period_end: boolean;
    has_paddle_customer: boolean;
  } | null;
}

export async function getAccountOverview(user: SessionUser): Promise<AccountOverview> {
  const row = await queryOne<RawSubscription & { billing_provider: string | null }>(
    `select user_id, plan, status, billing_provider, paddle_subscription_id, paddle_customer_id, price_id,
            current_period_start, current_period_end, cancel_at_period_end
       from subscriptions where user_id = $1`,
    [user.id],
  );
  return {
    user,
    subscription: row
      ? {
          plan: effectivePlan(row),
          status: row.status,
          billing_provider: row.billing_provider ?? null,
          current_period_end: toIso(row.current_period_end),
          cancel_at_period_end: Boolean(row.cancel_at_period_end),
          has_paddle_customer: Boolean(row.paddle_customer_id),
        }
      : null,
  };
}

export async function exportAccountData(userId: string): Promise<Record<string, unknown>> {
  const user = await findUserById(userId);
  if (!user) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  const [cases, runs, reports, usage, subscription] = await Promise.all([
    query(
      `select id, title, one_liner, description, customer, business_model, price_point, stage, geography,
              founder_advantage, links, notes, status, latest_run_id, archived_at, created_at, updated_at
         from cases where user_id = $1 order by created_at asc`,
      [userId],
    ),
    query(
      `select id, case_id, version, title, plan, engine, engine_label, status, progress, created_at, started_at, completed_at,
              share_enabled, share_token
         from audit_runs where user_id = $1 order by created_at asc`,
      [userId],
    ),
    query(
      `select run_id, case_id, verdict, score, raw_score, confidence, summary, engine, engine_label, grounding_rate,
              verified_citations, unverified_citations, total_citations, evidence_count, created_at
         from audit_reports where user_id = $1 order by created_at asc`,
      [userId],
    ),
    query(`select kind, quantity, run_id, metadata, created_at from usage_events where user_id = $1 order by created_at asc`, [userId]),
    queryOne(
      `select plan, status, billing_provider, current_period_start, current_period_end, cancel_at_period_end
         from subscriptions where user_id = $1`,
      [userId],
    ),
  ]);
  return {
    exported_at: new Date().toISOString(),
    account: {
      id: user.id,
      email: user.email,
      name: user.name,
      email_verified_at: toIso(user.email_verified_at),
      google_linked: Boolean(user.google_sub),
      created_at: toIso(user.created_at),
    },
    subscription: subscription ?? null,
    cases,
    runs,
    reports,
    usage_events: usage,
    note: 'Full report payloads and evidence dossiers are available per run through the Evidence Envelope export.',
  };
}

export async function deleteAccount(userId: string, password: string | null): Promise<void> {
  const user = await findUserById(userId);
  if (!user) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  if (user.password_hash) {
    const ok = await verifyPassword(password ?? '', user.password_hash);
    if (!ok) throw new ApiError(400, 'INVALID_PASSWORD', 'Your password is incorrect.');
  }
  const sub = await queryOne<RawSubscription & { billing_provider: string | null }>(
    `select user_id, plan, status, billing_provider, paddle_subscription_id, paddle_customer_id, price_id,
            current_period_start, current_period_end, cancel_at_period_end
       from subscriptions where user_id = $1`,
    [userId],
  );
  if (sub && sub.billing_provider === 'paddle' && sub.paddle_subscription_id && effectivePlan(sub) !== 'free') {
    throw new ApiError(
      409,
      'ACTIVE_SUBSCRIPTION',
      'Your paid subscription is still active. Cancel it in the billing portal first, then delete your account.',
    );
  }
  await execute(`delete from users where id = $1`, [userId]);
  const tpl = accountDeletedTemplate(user.name);
  // The user row is gone, so the outbox row is written without a user_id.
  await sendEmail({ to: user.email, ...tpl, kind: 'account_deleted', userId: null });
  await recordAuthEvent(null, 'account_deleted', {});
}

export async function notifyAuditComplete(input: { userId: string; email: string; name: string; caseTitle: string; verdict: string; score: number; runId: string }): Promise<void> {
  const tpl = auditCompleteTemplate(input);
  await sendEmail({ to: input.email, ...tpl, kind: 'audit_complete', userId: input.userId });
}
