import { deleteAccount } from '@/lib/account';
import { requireUser } from '@/lib/auth/guards';
import { clearSessionCookie } from '@/lib/auth/session';
import { assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';
import { deleteAccountSchema } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    await enforceRateLimit(`account:delete:${user.id}`, 5, 900, 'Too many delete attempts. Try again in a few minutes.');
    const body = await parseJsonBody(req, deleteAccountSchema);
    await deleteAccount(user.id, body.password || null);
    const res = json({ ok: true });
    clearSessionCookie(res);
    return res;
  } catch (err) {
    return handleRouteError(err);
  }
}
