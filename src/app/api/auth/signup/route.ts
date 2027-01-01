import { signupAccount } from '@/lib/account';
import { setSessionCookie } from '@/lib/auth/session';
import { assertSameOrigin, clientIp, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';
import { signupSchema } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ip = clientIp(req);
    await enforceRateLimit(`signup:ip:${ip}`, 10, 3600, 'Too many sign-up attempts from this address. Try again later.');
    const body = await parseJsonBody(req, signupSchema);
    const result = await signupAccount(body, { ip, userAgent: req.headers.get('user-agent') });
    const res = json({ user: result.user, requires_verification: result.requiresVerification }, 201);
    setSessionCookie(res, result.token, result.expiresAt);
    return res;
  } catch (err) {
    return handleRouteError(err);
  }
}
