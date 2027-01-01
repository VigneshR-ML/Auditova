import { verifyEmailWithToken } from '@/lib/account';
import { assertSameOrigin, clientIp, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';
import { verifySchema } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await enforceRateLimit(`verify:ip:${clientIp(req)}`, 20, 900, 'Too many verification attempts. Try again in a few minutes.');
    const body = await parseJsonBody(req, verifySchema);
    const result = await verifyEmailWithToken(body.token);
    return json({ ok: true, already_verified: result.alreadyVerified });
  } catch (err) {
    return handleRouteError(err);
  }
}
