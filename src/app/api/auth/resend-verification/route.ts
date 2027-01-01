import { sendVerificationEmail } from '@/lib/account';
import { requireUser } from '@/lib/auth/guards';
import { assertSameOrigin, handleRouteError, json } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    if (user.email_verified_at) return json({ ok: true, already_verified: true });
    await enforceRateLimit(`verify:resend:${user.id}`, 3, 900, 'A verification email was sent recently. Check your inbox, or try again in a few minutes.');
    await sendVerificationEmail({ id: user.id, email: user.email, name: user.name });
    return json({ ok: true, message: 'Verification email sent. Check your inbox.' });
  } catch (err) {
    return handleRouteError(err);
  }
}
