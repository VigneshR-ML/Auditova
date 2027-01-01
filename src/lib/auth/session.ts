// Database-backed sessions. The browser holds a random 256-bit token in an
// httpOnly cookie; only its SHA-256 hash is stored, so a database leak does not
// expose live sessions.

import { cookies } from 'next/headers';
import type { NextResponse } from 'next/server';
import { execute, queryOne } from '@/lib/db';
import { isProduction } from '@/lib/env';
import { randomToken, sha256Hex } from '@/lib/utils/crypto';

export const SESSION_COOKIE = 'auditova_session';
export const OAUTH_STATE_COOKIE = 'auditova_oauth_state';
export const SESSION_TTL_DAYS = 30;
const SESSION_TOUCH_MS = 60 * 60 * 1000;

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  email_verified_at: string | null;
  has_password: boolean;
  google_linked: boolean;
  created_at: string;
}

export interface CurrentSession {
  user: SessionUser;
  session_id: string;
}

function iso(value: unknown): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function mapUser(row: Record<string, any>): SessionUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name ?? '',
    email_verified_at: iso(row.email_verified_at),
    has_password: Boolean(row.has_password),
    google_linked: Boolean(row.google_sub),
    created_at: iso(row.created_at) ?? new Date().toISOString(),
  };
}

export async function createSession(
  userId: string,
  meta: { ip?: string | null; userAgent?: string | null; ttlDays?: number } = {},
): Promise<{ token: string; expiresAt: Date; sessionId: string }> {
  const token = randomToken(32);
  const ttlDays = meta.ttlDays ?? SESSION_TTL_DAYS;
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);
  const row = await queryOne<{ id: string }>(
    `insert into sessions (user_id, token_hash, user_agent, ip, expires_at)
     values ($1, $2, $3, $4, $5) returning id`,
    [userId, sha256Hex(token), (meta.userAgent ?? '').slice(0, 300) || null, (meta.ip ?? '').slice(0, 64) || null, expiresAt.toISOString()],
  );
  return { token, expiresAt, sessionId: row!.id };
}

export async function getSessionByToken(token: string | null | undefined): Promise<CurrentSession | null> {
  if (!token || token.length < 20 || token.length > 200) return null;
  const row = await queryOne(
    `select s.id as session_id, s.last_seen_at,
            u.id, u.email, u.name, u.email_verified_at, u.created_at,
            (u.password_hash is not null) as has_password, u.google_sub
       from sessions s
       join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`,
    [sha256Hex(token)],
  );
  if (!row) return null;
  const lastSeen = row.last_seen_at ? new Date(String(row.last_seen_at)).getTime() : 0;
  if (Date.now() - lastSeen > SESSION_TOUCH_MS) {
    // Sliding touch; failures here must never break authentication.
    execute(`update sessions set last_seen_at = now() where id = $1`, [row.session_id]).catch(() => {});
  }
  return { user: mapUser(row), session_id: row.session_id };
}

/** Read the current session from Next.js request cookies (RSC or route handler). */
export async function getCurrentSession(): Promise<CurrentSession | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  return getSessionByToken(token);
}

export async function getCurrentUser(): Promise<SessionUser | null> {
  const session = await getCurrentSession();
  return session?.user ?? null;
}

export async function destroySession(token: string | null | undefined): Promise<void> {
  if (!token) return;
  await execute(`delete from sessions where token_hash = $1`, [sha256Hex(token)]);
}

export async function destroyAllSessions(userId: string, exceptSessionId?: string | null): Promise<void> {
  if (exceptSessionId) {
    await execute(`delete from sessions where user_id = $1 and id <> $2`, [userId, exceptSessionId]);
  } else {
    await execute(`delete from sessions where user_id = $1`, [userId]);
  }
}

export async function deleteSessionById(sessionId: string, userId: string): Promise<void> {
  await execute(`delete from sessions where id = $1 and user_id = $2`, [sessionId, userId]);
}

export function setSessionCookie(res: NextResponse, token: string, expiresAt: Date): void {
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction(),
    path: '/',
    expires: expiresAt,
    maxAge: Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)),
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction(),
    path: '/',
    maxAge: 0,
    expires: new Date(0),
  });
}

export async function cleanupExpiredSessions(): Promise<void> {
  await execute(`delete from sessions where expires_at < now() - interval '7 days'`);
}
