import { requireUser } from '@/lib/auth/guards';
import { getGrillSession, toGrillView } from '@/lib/grilling/store';
import { ApiError, handleRouteError, json } from '@/lib/http';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const rec = await getGrillSession(id, user.id);
    if (!rec) throw new ApiError(404, 'NOT_FOUND', 'Grill session not found.');
    return json({ session: toGrillView(rec) });
  } catch (err) {
    return handleRouteError(err);
  }
}
