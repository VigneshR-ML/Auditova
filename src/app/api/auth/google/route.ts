import { NextResponse } from 'next/server';
import { OAUTH_STATE_COOKIE } from '@/lib/auth/session';
import { appUrl, googleOAuthConfigured, isProduction } from '@/lib/env';
import { randomToken } from '@/lib/utils/crypto';

export async function GET() {
  if (!googleOAuthConfigured()) {
    return new NextResponse(null, { status: 303, headers: { location: '/login?error=google_unavailable', 'cache-control': 'no-store' } });
  }
  const state = randomToken(24);
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!,
    redirect_uri: `${appUrl()}/api/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    access_type: 'online',
    prompt: 'select_account',
  });
  const res = NextResponse.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`, 302);
  res.cookies.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProduction(),
    path: '/api/auth/google',
    maxAge: 600,
  });
  return res;
}
