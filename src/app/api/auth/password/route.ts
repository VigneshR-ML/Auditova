import { changePassword } from '@/lib/account';
import { requireSession } from '@/lib/auth/guards';
import { assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';
import { changePasswordSchema } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const session = await requireSession();
    await enforceRateLimit(`password:change:${session.user.id}`, 8, 900, 'Too many password attempts. Try again in a few minutes.');
    const body = await parseJsonBody(req, changePasswordSchema);
    await changePassword(session.user.id, body.current_password || null, body.new_password, session.session_id);
    return json({ ok: true, message: 'Password updated. Other sessions have been signed out.' });
  } catch (err) {
    return handleRouteError(err);
  }
}
