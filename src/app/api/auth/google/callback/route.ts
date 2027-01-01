import { NextResponse } from 'next/server';
import { queryOne, withTransaction } from '@/lib/db';
import { appUrl, googleOAuthConfigured } from '@/lib/env';
import { createSession, OAUTH_STATE_COOKIE, setSessionCookie } from '@/lib/auth/session';
import { safeEqual } from '@/lib/utils/crypto';

interface GoogleClaims {
  sub?: string;
  email?: string;
  email_verified?: boolean | string;
  name?: string;
  aud?: string;
  iss?: string;
  exp?: number;
}

function fail(reason: string): NextResponse {
  const res = new NextResponse(null, { status: 303, headers: { location: `/login?error=${encodeURIComponent(reason)}`, 'cache-control': 'no-store' } });
  res.cookies.set(OAUTH_STATE_COOKIE, '', { path: '/api/auth/google', maxAge: 0 });
  return res;
}

function decodeIdToken(idToken: string): GoogleClaims | null {
  const parts = idToken.split('.');
  if (parts.length !== 3) return null;
  try {
    const json = Buffer.from(parts[1]!, 'base64url').toString('utf8');
    const claims = JSON.parse(json) as GoogleClaims;
    if (!claims || typeof claims !== 'object') return null;
    return claims;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  if (!googleOAuthConfigured()) return fail('google_unavailable');
  const url = new URL(req.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const error = url.searchParams.get('error');
  if (error || !code || !state) return fail('google_cancelled');

  const cookieState = req.headers
    .get('cookie')
    ?.split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${OAUTH_STATE_COOKIE}=`))
    ?.slice(OAUTH_STATE_COOKIE.length + 1);
  if (!cookieState || !safeEqual(cookieState, state)) return fail('google_state');

  let claims: GoogleClaims | null = null;
  try {
    const body = new URLSearchParams({
      code,
      client_id: process.env.GOOGLE_CLIENT_ID!,
      client_secret: process.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: `${appUrl()}/api/auth/google/callback`,
      grant_type: 'authorization_code',
    });
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!tokenRes.ok) return fail('google_exchange');
    const tokenJson = (await tokenRes.json()) as { id_token?: string };
    if (!tokenJson.id_token) return fail('google_exchange');
    claims = decodeIdToken(tokenJson.id_token);
  } catch {
    return fail('google_exchange');
  }
  if (!claims) return fail('google_exchange');

  const nowSec = Math.floor(Date.now() / 1000);
  const issuerOk = claims.iss === 'https://accounts.google.com' || claims.iss === 'accounts.google.com';
  const verified = claims.email_verified === true || claims.email_verified === 'true';
  if (
    !claims.sub ||
    !claims.email ||
    claims.aud !== process.env.GOOGLE_CLIENT_ID ||
    !issuerOk ||
    typeof claims.exp !== 'number' ||
    claims.exp <= nowSec ||
    !verified
  ) {
    return fail('google_unverified');
  }

  const email = claims.email.trim().toLowerCase();
  const name = (claims.name || email.split('@')[0] || 'Founder').trim().slice(0, 120);
  const sub = claims.sub;

  try {
    const userId = await withTransaction(async (client) => {
      const bySub = await client.query(`select id from users where google_sub = $1 for update`, [sub]);
      if (bySub.rows[0]) return bySub.rows[0].id as string;
      const byEmail = await client.query(`select id, google_sub from users where lower(email) = $1 for update`, [email]);
      if (byEmail.rows[0]) {
        const id = byEmail.rows[0].id as string;
        // Never silently steal an account already linked to a different Google identity.
        if (byEmail.rows[0].google_sub && byEmail.rows[0].google_sub !== sub) {
          throw new Error('google_conflict');
        }
        await client.query(
          `update users set google_sub = $2, email_verified_at = coalesce(email_verified_at, now()), updated_at = now() where id = $1`,
          [id, sub],
        );
        return id;
      }
      const inserted = await client.query(
        `insert into users (email, name, google_sub, email_verified_at) values ($1, $2, $3, now())
         returning id`,
        [email, name, sub],
      );
      return inserted.rows[0].id as string;
    });
    const session = await createSession(userId, { ip: req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? null, userAgent: req.headers.get('user-agent') });
    await queryOne(`insert into product_events (user_id, name, props) values ($1, 'user_logged_in', '{"method":"google"}'::jsonb)`, [userId]);
    const res = new NextResponse(null, { status: 303, headers: { location: '/app', 'cache-control': 'no-store' } });
    res.cookies.set(OAUTH_STATE_COOKIE, '', { path: '/api/auth/google', maxAge: 0 });
    setSessionCookie(res, session.token, session.expiresAt);
    return res;
  } catch (err) {
    if (err instanceof Error && err.message === 'google_conflict') return fail('google_conflict');
    console.error('[oauth] google callback failed:', err instanceof Error ? err.message : err);
    return fail('google_failed');
  }
}
