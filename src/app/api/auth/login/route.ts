import { authenticateWithPassword } from '@/lib/account';
import { setSessionCookie } from '@/lib/auth/session';
import { ApiError, assertSameOrigin, clientIp, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit, RateLimitError, rateLimit } from '@/lib/ratelimit';
import { loginSchema } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ip = clientIp(req);
    await enforceRateLimit(`login:ip:${ip}`, 60, 900, 'Too many sign-in attempts from this address. Try again in a few minutes.');
    const body = await parseJsonBody(req, loginSchema);
    const emailLimit = await rateLimit(`login:email:${body.email}`, 12, 900);
    if (!emailLimit.allowed) {
      throw new RateLimitError(
        'Too many sign-in attempts for this account. Try again in a few minutes.',
        emailLimit.retryAfterSec,
      );
    }
    const result = await authenticateWithPassword(body.email, body.password, {
      ip,
      userAgent: req.headers.get('user-agent'),
    });
    if (!result) throw new ApiError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');
    const res = json({ user: result.user, requires_verification: result.requiresVerification });
    setSessionCookie(res, result.token, result.expiresAt);
    return res;
  } catch (err) {
    return handleRouteError(err);
  }
}
