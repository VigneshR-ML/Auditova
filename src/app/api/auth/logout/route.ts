import { cookies } from 'next/headers';
import { destroySession, SESSION_COOKIE, clearSessionCookie } from '@/lib/auth/session';
import { assertSameOrigin, handleRouteError, json } from '@/lib/http';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const store = await cookies();
    await destroySession(store.get(SESSION_COOKIE)?.value);
    const res = json({ ok: true });
    clearSessionCookie(res);
    return res;
  } catch (err) {
    return handleRouteError(err);
  }
}
