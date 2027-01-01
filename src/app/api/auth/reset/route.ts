import { resetPasswordWithToken } from '@/lib/account';
import { assertSameOrigin, clientIp, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';
import { resetSchema } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    await enforceRateLimit(`reset:ip:${clientIp(req)}`, 15, 900, 'Too many reset attempts. Try again in a few minutes.');
    const body = await parseJsonBody(req, resetSchema);
    const result = await resetPasswordWithToken(body.token, body.password);
    return json({ ok: true, email: result.email, message: 'Password updated. Sign in with your new password.' });
  } catch (err) {
    return handleRouteError(err);
  }
}
