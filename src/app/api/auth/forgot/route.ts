import { requestPasswordReset } from '@/lib/account';
import { assertSameOrigin, clientIp, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';
import { forgotSchema } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ip = clientIp(req);
    await enforceRateLimit(`forgot:ip:${ip}`, 10, 900, 'Too many reset requests from this address. Try again in a few minutes.');
    const body = await parseJsonBody(req, forgotSchema);
    await enforceRateLimit(`forgot:email:${body.email}`, 3, 900, 'A reset email was requested recently. Check your inbox, or try again in a few minutes.');
    await requestPasswordReset(body.email);
    // Always the same answer so the endpoint cannot be used to discover accounts.
    return json({ ok: true, message: 'If an account exists for that email, a reset link is on its way.' });
  } catch (err) {
    return handleRouteError(err);
  }
}
