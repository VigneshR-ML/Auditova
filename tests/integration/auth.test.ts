import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

vi.mock('next/headers', async () => {
  const { cookieJar } = await import('./helpers');
  return {
    cookies: async () => ({
      get: (name: string) => (name === 'auditova_session' && cookieJar.token ? { name, value: cookieJar.token } : undefined),
    }),
  };
});

import { closeDb, execute, queryOne } from '@/lib/db';
import {
  authenticateWithPassword,
  changePassword,
  deleteAccount,
  exportAccountData,
  findUserByEmail,
  requestPasswordReset,
  resetPasswordWithToken,
  signupAccount,
  verifyEmailWithToken,
} from '@/lib/account';
import {
  createSession,
  destroyAllSessions,
  destroySession,
  getSessionByToken,
} from '@/lib/auth/session';
import { checkPasswordStrength, hashPassword, verifyPassword } from '@/lib/auth/password';
import { requireVerifiedUser } from '@/lib/auth/guards';
import { POST as signupRoute } from '@/app/api/auth/signup/route';
import { POST as loginRoute } from '@/app/api/auth/login/route';
import { POST as logoutRoute } from '@/app/api/auth/logout/route';
import { GET as meRoute } from '@/app/api/auth/me/route';
import {
  APP_ORIGIN,
  PASSWORD,
  authAs,
  createTestUser,
  jsonRequest,
  readJson,
  resetDb,
  setSubscription,
  type ErrorLike,
} from './helpers';

let ipCounter = 0;
function freshIp(): string {
  ipCounter += 1;
  return `203.0.113.${ipCounter}`;
}

function post(path: string, body: unknown, headers: Record<string, string> = {}): Request {
  return jsonRequest(path, 'POST', body, { 'x-forwarded-for': freshIp(), ...headers });
}

function tokenFromEmail(text: string, path: 'verify' | 'reset'): string {
  const m = text.match(new RegExp(`${path}\\?token=([A-Za-z0-9_-]+)`));
  if (!m) throw new Error(`No ${path} token in email: ${text.slice(0, 200)}`);
  return m[1]!;
}

const createdEmails: string[] = [];
function uniqueEmail(prefix = 'founder'): string {
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.test`;
  createdEmails.push(email);
  return email;
}

describe('password hashing and policy', () => {
  it('hashes with scrypt, stores a parameterised format, and verifies', async () => {
    const hash = await hashPassword('s3cure-passphrase');
    expect(hash).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    expect(hash).not.toContain('s3cure-passphrase');
    expect(await verifyPassword('s3cure-passphrase', hash)).toBe(true);
    expect(await verifyPassword('wrong-passphrase', hash)).toBe(false);
    expect(await verifyPassword('anything', null)).toBe(false);
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
    expect(await verifyPassword('anything', 'scrypt$999999999$8$1$c2FsdA$aGFzaA')).toBe(false);
    // Deterministic salt → two hashes of the same password differ.
    expect(await hashPassword('s3cure-passphrase')).not.toBe(hash);
  });

  it('enforces the password policy', () => {
    expect(checkPasswordStrength('short').ok).toBe(false);
    expect(checkPasswordStrength('a'.repeat(201)).ok).toBe(false);
    expect(checkPasswordStrength('password123').ok).toBe(false);
    expect(checkPasswordStrength('Auditova').ok).toBe(false);
    expect(checkPasswordStrength('MyEmailIsAlice-99', 'alice@example.test').ok).toBe(false);
    expect(checkPasswordStrength('Correct-Horse-9472', 'alice@example.test').ok).toBe(true);
  });
});

describe('accounts, sessions and email tokens (service layer)', () => {
  beforeAll(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('signs up an account with a hashed password, session and welcome email', async () => {
    const email = uniqueEmail('Signup');
    const result = await signupAccount({ email: email.toUpperCase(), name: '  Ada   Founder ', password: 'Correct-Horse-9472' });
    expect(result.user.email).toBe(email.toLowerCase());
    expect(result.user.name).toBe('Ada Founder');
    expect(result.user.has_password).toBe(true);
    expect(result.user.email_verified_at).not.toBeNull();
    expect(result.requiresVerification).toBe(false);
    expect(result.token.length).toBeGreaterThanOrEqual(40);

    const row = await findUserByEmail(email);
    expect(row?.password_hash).not.toContain('Correct-Horse-9472');
    expect(row?.password_hash?.startsWith('scrypt$')).toBe(true);

    const session = await getSessionByToken(result.token);
    expect(session?.user.id).toBe(result.user.id);

    const mail = await queryOne<{ kind: string; to_email: string }>(
      `select kind, to_email from email_outbox where user_id = $1 order by created_at desc limit 1`,
      [result.user.id],
    );
    expect(mail).toEqual({ kind: 'welcome', to_email: email.toLowerCase() });
  });

  it('rejects duplicate emails (case-insensitively) and weak passwords', async () => {
    const email = uniqueEmail('Dup');
    await signupAccount({ email, name: 'First', password: 'Correct-Horse-9472' });
    await expect(signupAccount({ email: email.toUpperCase(), name: 'Second', password: 'Correct-Horse-9472' })).rejects.toMatchObject({
      status: 409,
      code: 'EMAIL_IN_USE',
    });
    await expect(signupAccount({ email: uniqueEmail('Weak'), name: 'Third', password: 'password' })).rejects.toMatchObject({
      status: 400,
      code: 'WEAK_PASSWORD',
    });
  });

  it('authenticates with a password and refuses bad credentials', async () => {
    const email = uniqueEmail('Login');
    const signup = await signupAccount({ email, name: 'Login User', password: 'Correct-Horse-9472' });
    const ok = await authenticateWithPassword(email.toUpperCase(), 'Correct-Horse-9472');
    expect(ok?.user.id).toBe(signup.user.id);
    expect(ok?.token).not.toBe(signup.token);
    expect(await authenticateWithPassword(email, 'wrong-password')).toBeNull();
    expect(await authenticateWithPassword(uniqueEmail('ghost'), 'Correct-Horse-9472')).toBeNull();
  });

  it('expires, destroys and bulk-revokes sessions', async () => {
    const email = uniqueEmail('Session');
    const signup = await signupAccount({ email, name: 'Session User', password: 'Correct-Horse-9472' });
    const userId = signup.user.id;

    const expired = await createSession(userId, { ttlDays: -1 });
    expect(await getSessionByToken(expired.token)).toBeNull();
    expect(await getSessionByToken(signup.token)).not.toBeNull();
    expect(await getSessionByToken('too-short')).toBeNull();
    expect(await getSessionByToken(null)).toBeNull();

    const second = await createSession(userId);
    const third = await createSession(userId);
    await destroySession(second.token);
    expect(await getSessionByToken(second.token)).toBeNull();
    expect(await getSessionByToken(third.token)).not.toBeNull();

    // Keep only the original session; every other session is signed out.
    const current = await getSessionByToken(signup.token);
    await destroyAllSessions(userId, current!.session_id);
    expect(await getSessionByToken(third.token)).toBeNull();
    expect(await getSessionByToken(signup.token)).not.toBeNull();
  });

  it('verifies email addresses with single-use tokens when verification is required', async () => {
    const email = uniqueEmail('Verify');
    const prev = process.env.REQUIRE_EMAIL_VERIFICATION;
    process.env.REQUIRE_EMAIL_VERIFICATION = 'true';
    try {
      const signup = await signupAccount({ email, name: 'Verify User', password: 'Correct-Horse-9472' });
      expect(signup.requiresVerification).toBe(true);
      expect(signup.user.email_verified_at).toBeNull();

      const mail = await queryOne<{ kind: string; text: string }>(
        `select kind, text from email_outbox where user_id = $1 order by created_at desc limit 1`,
        [signup.user.id],
      );
      expect(mail?.kind).toBe('verify_email');
      const token = tokenFromEmail(mail!.text, 'verify');

      // Unverified users are blocked by the verified-user guard.
      authAs(signup.token);
      await expect(requireVerifiedUser()).rejects.toMatchObject({ status: 403, code: 'EMAIL_NOT_VERIFIED' });
      authAs(null);

      const verified = await verifyEmailWithToken(token);
      expect(verified.alreadyVerified).toBe(false);
      expect((await findUserByEmail(email))?.email_verified_at).not.toBeNull();
      await expect(verifyEmailWithToken(token)).rejects.toMatchObject({ status: 400, code: 'INVALID_TOKEN' });
      await expect(verifyEmailWithToken('nonexistent-token-value')).rejects.toMatchObject({ status: 400, code: 'INVALID_TOKEN' });

      authAs(signup.token);
      const user = await requireVerifiedUser();
      expect(user.email_verified_at).not.toBeNull();
      authAs(null);
    } finally {
      authAs(null);
      process.env.REQUIRE_EMAIL_VERIFICATION = prev;
    }
  });

  it('resets a password with a single-use token and revokes old sessions', async () => {
    const email = uniqueEmail('Reset');
    const signup = await signupAccount({ email, name: 'Reset User', password: 'Correct-Horse-9472' });

    // Unknown email: no email is sent and no error is revealed.
    const unknown = uniqueEmail('nobody');
    await requestPasswordReset(unknown);
    expect(await queryOne(`select 1 from email_outbox where to_email = $1`, [unknown])).toBeNull();

    await requestPasswordReset(email);
    const mail = await queryOne<{ kind: string; text: string }>(
      `select kind, text from email_outbox where user_id = $1 and kind = 'reset_password' order by created_at desc limit 1`,
      [signup.user.id],
    );
    expect(mail).toBeTruthy();
    const token = tokenFromEmail(mail!.text, 'reset');

    await expect(resetPasswordWithToken(token, 'short')).rejects.toMatchObject({ status: 400, code: 'WEAK_PASSWORD' });
    const reset = await resetPasswordWithToken(token, 'Brand-New-Passphrase-77');
    expect(reset.email).toBe(email.toLowerCase());

    // Old sessions are gone, old password fails, new password works.
    expect(await getSessionByToken(signup.token)).toBeNull();
    expect(await authenticateWithPassword(email, 'Correct-Horse-9472')).toBeNull();
    const login = await authenticateWithPassword(email, 'Brand-New-Passphrase-77');
    expect(login?.user.id).toBe(signup.user.id);

    await expect(resetPasswordWithToken(token, 'Another-Passphrase-88')).rejects.toMatchObject({ status: 400, code: 'INVALID_TOKEN' });
    await expect(resetPasswordWithToken('bogus-token-value-123', 'Another-Passphrase-88')).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_TOKEN',
    });
  });

  it('changes a password only with the current password and keeps the current session', async () => {
    const email = uniqueEmail('Change');
    const signup = await signupAccount({ email, name: 'Change User', password: 'Correct-Horse-9472' });
    const userId = signup.user.id;
    const current = await getSessionByToken(signup.token);
    const other = await createSession(userId);

    await expect(changePassword(userId, 'wrong-current', 'New-Passphrase-123', current!.session_id)).rejects.toMatchObject({
      status: 400,
      code: 'INVALID_PASSWORD',
    });
    await expect(changePassword(userId, 'Correct-Horse-9472', 'short', current!.session_id)).rejects.toMatchObject({
      status: 400,
      code: 'WEAK_PASSWORD',
    });

    await changePassword(userId, 'Correct-Horse-9472', 'New-Passphrase-123', current!.session_id);
    expect(await getSessionByToken(other.token)).toBeNull();
    expect(await getSessionByToken(signup.token)).not.toBeNull();
    expect(await authenticateWithPassword(email, 'New-Passphrase-123')).not.toBeNull();
    expect(await authenticateWithPassword(email, 'Correct-Horse-9472')).toBeNull();
  });

  it('exports account data and deletes accounts (blocking while a paid Paddle subscription is active)', async () => {
    const user = await createTestUser();
    const exported = await exportAccountData(user.id);
    expect(exported.account).toMatchObject({ id: user.id, email: user.email });
    expect(Array.isArray(exported.cases)).toBe(true);
    expect(Array.isArray(exported.usage_events)).toBe(true);

    // Wrong password is rejected.
    await expect(deleteAccount(user.id, 'not-the-password')).rejects.toMatchObject({ status: 400, code: 'INVALID_PASSWORD' });

    // Active paid Paddle subscription blocks deletion.
    await setSubscription(user.id, 'pro');
    await execute(`update subscriptions set billing_provider = 'paddle', paddle_subscription_id = $2 where user_id = $1`, [
      user.id,
      `sub_${user.id.slice(0, 8)}`,
    ]);
    await expect(deleteAccount(user.id, PASSWORD)).rejects.toMatchObject({ status: 409, code: 'ACTIVE_SUBSCRIPTION' });
    expect(await findUserByEmail(user.email)).not.toBeNull();

    // Removing the subscription allows deletion and queues the confirmation email.
    await execute(`delete from subscriptions where user_id = $1`, [user.id]);
    await deleteAccount(user.id, PASSWORD);
    expect(await findUserByEmail(user.email)).toBeNull();
    const mail = await queryOne<{ kind: string }>(
      `select kind from email_outbox where to_email = $1 order by created_at desc limit 1`,
      [user.email],
    );
    expect(mail?.kind).toBe('account_deleted');
  });
});

describe('auth route handlers', () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    await resetDb();
    user = await createTestUser({ email: uniqueEmail('Route'), name: 'Route User' });
  });

  afterAll(async () => {
    authAs(null);
    await closeDb();
  });

  it('POST /api/auth/signup creates an account, sets an httpOnly session cookie and honours CSRF checks', async () => {
    const email = uniqueEmail('route-signup');
    const res = await signupRoute(post('/api/auth/signup', { name: 'New Founder', email, password: 'Correct-Horse-9472' }));
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('auditova_session=');
    expect(cookie.toLowerCase()).toContain('httponly');
    expect(cookie.toLowerCase()).toContain('samesite=lax');
    const body = await readJson<{ user: { email: string; name: string }; requires_verification: boolean }>(res);
    expect(body.user.email).toBe(email.toLowerCase());
    expect(body.requires_verification).toBe(false);
    expect(JSON.stringify(body)).not.toContain('Correct-Horse-9472');
    expect(body.user).not.toHaveProperty('password_hash');
    expect((body.user as { has_password?: boolean }).has_password).toBe(true);

    const badOrigin = await signupRoute(
      post('/api/auth/signup', { name: 'X', email: uniqueEmail(), password: 'Correct-Horse-9472' }, { origin: 'https://evil.example' }),
    );
    expect(badOrigin.status).toBe(403);
    expect((await readJson<ErrorLike>(badOrigin)).error.code).toBe('BAD_ORIGIN');

    const crossSite = await signupRoute(
      post(
        '/api/auth/signup',
        { name: 'X', email: uniqueEmail(), password: 'Correct-Horse-9472' },
        { 'sec-fetch-site': 'cross-site', origin: APP_ORIGIN },
      ),
    );
    expect(crossSite.status).toBe(403);
    expect((await readJson<ErrorLike>(crossSite)).error.code).toBe('BAD_ORIGIN');

    const plain = await signupRoute(
      new Request(`${APP_ORIGIN}/api/auth/signup`, {
        method: 'POST',
        headers: { origin: APP_ORIGIN, 'content-type': 'text/plain', 'x-forwarded-for': freshIp() },
        body: JSON.stringify({ name: 'X', email: uniqueEmail(), password: 'Correct-Horse-9472' }),
      }),
    );
    expect(plain.status).toBe(415);
    expect((await readJson<ErrorLike>(plain)).error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const invalid = await signupRoute(post('/api/auth/signup', { name: '', email: 'not-an-email', password: 'short' }));
    expect(invalid.status).toBe(400);
    const invalidBody = await readJson<ErrorLike>(invalid);
    expect(invalidBody.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(invalidBody.error.details)).toBe(true);
    expect((invalidBody.error.details as unknown as { path: string }[]).map((d) => d.path).sort()).toEqual([
      'email',
      'name',
      'password',
    ]);

    const duplicate = await signupRoute(post('/api/auth/signup', { name: 'Again', email, password: 'Correct-Horse-9472' }));
    expect(duplicate.status).toBe(409);
    expect((await readJson<ErrorLike>(duplicate)).error.code).toBe('EMAIL_IN_USE');
  });

  it('POST /api/auth/login issues a session cookie and returns uniform errors for bad credentials', async () => {
    const res = await loginRoute(post('/api/auth/login', { email: user.email.toUpperCase(), password: PASSWORD }));
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie') ?? '';
    expect(cookie).toContain('auditova_session=');
    const body = await readJson<{ user: { id: string; email: string } }>(res);
    expect(body.user.id).toBe(user.id);

    const wrong = await loginRoute(post('/api/auth/login', { email: user.email, password: 'wrong-password' }));
    expect(wrong.status).toBe(401);
    expect((await readJson<ErrorLike>(wrong)).error.code).toBe('INVALID_CREDENTIALS');

    const unknown = await loginRoute(post('/api/auth/login', { email: uniqueEmail('ghost'), password: PASSWORD }));
    expect(unknown.status).toBe(401);
    expect((await readJson<ErrorLike>(unknown)).error.message).toBe('Email or password is incorrect.');

    const malformed = await loginRoute(post('/api/auth/login', { email: 'nope', password: '' }));
    expect(malformed.status).toBe(400);
    expect((await readJson<ErrorLike>(malformed)).error.code).toBe('VALIDATION_ERROR');
  });

  it('rate-limits repeated failed logins for one account with a retry-after header', async () => {
    const email = uniqueEmail('ratelimit');
    const ip = freshIp();
    let last: Response | null = null;
    for (let i = 0; i < 12; i++) {
      last = await loginRoute(post('/api/auth/login', { email, password: 'definitely-wrong' }, { 'x-forwarded-for': ip }));
      expect(last.status).toBe(401);
    }
    const limited = await loginRoute(post('/api/auth/login', { email, password: 'definitely-wrong' }, { 'x-forwarded-for': ip }));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);
    const body = await readJson<ErrorLike & { error: { details: { retry_after: number } } }>(limited);
    expect(body.error.code).toBe('RATE_LIMITED');
    expect(body.error.details.retry_after).toBeGreaterThan(0);
  });

  it('GET /api/auth/me requires a session and reports the plan quota', async () => {
    authAs(null);
    const anon = await meRoute();
    expect(anon.status).toBe(401);
    expect((await readJson<ErrorLike>(anon)).error.code).toBe('UNAUTHENTICATED');

    authAs(user.token);
    const res = await meRoute();
    expect(res.status).toBe(200);
    const body = await readJson<{
      user: { id: string; email: string };
      quota: { plan: string; audits_limit: number; exports: boolean; share_links: boolean };
      email_verification_required: boolean;
    }>(res);
    expect(body.user.id).toBe(user.id);
    expect(body.quota).toMatchObject({ plan: 'free', audits_limit: 3, exports: false, share_links: false });
    expect(body.email_verification_required).toBe(false);
  });

  it('POST /api/auth/logout revokes the session and clears the cookie', async () => {
    const fresh = await createSession(user.id);
    authAs(fresh.token);
    const res = await logoutRoute(jsonRequest('/api/auth/logout', 'POST', {}));
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie') ?? '').toContain('auditova_session=;');
    expect(await getSessionByToken(fresh.token)).toBeNull();
    // The helper-created session is untouched.
    expect(await getSessionByToken(user.token)).not.toBeNull();
    authAs(null);
  });

  it('POST /api/auth/signup rejects when the signup rate limit is exhausted for an IP', async () => {
    const ip = freshIp();
    for (let i = 0; i < 10; i++) {
      const res = await signupRoute(
        post('/api/auth/signup', { name: 'Bulk User', email: uniqueEmail('bulk'), password: 'Correct-Horse-9472' }, { 'x-forwarded-for': ip }),
      );
      expect(res.status).toBe(201);
    }
    const blocked = await signupRoute(
      post('/api/auth/signup', { name: 'Bulk User', email: uniqueEmail('bulk'), password: 'Correct-Horse-9472' }, { 'x-forwarded-for': ip }),
    );
    expect(blocked.status).toBe(429);
    expect((await readJson<ErrorLike>(blocked)).error.code).toBe('RATE_LIMITED');
  });
});
