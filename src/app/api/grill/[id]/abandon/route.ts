import { requireUser } from '@/lib/auth/guards';
import { getGrillSession, saveGrillSession, toGrillView } from '@/lib/grilling/store';
import { ApiError, assertSameOrigin, handleRouteError, json } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Abandon an unfinished grilling session. Filed sessions are left untouched. */
export async function POST(req: Request, ctx: Ctx) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    await enforceRateLimit(`grill:abandon:${user.id}`, 60, 3600, 'Too many requests. Try again later.');
    const rec = await getGrillSession(id, user.id);
    if (!rec) throw new ApiError(404, 'NOT_FOUND', 'Grill session not found.');
    if (rec.status === 'complete') throw new ApiError(409, 'GRILL_COMPLETE', 'This grilling session is already complete.');
    if (rec.status !== 'abandoned') {
      rec.status = 'abandoned';
      const saved = await saveGrillSession(rec);
      return json({ session: toGrillView(saved) });
    }
    return json({ session: toGrillView(rec) });
  } catch (err) {
    return handleRouteError(err);
  }
}
