import { requireUser } from '@/lib/auth/guards';
import { ApiError, assertSameOrigin, handleRouteError, json } from '@/lib/http';
import { cancelRun } from '@/lib/pipeline/runner';
import { getRunForUser } from '@/lib/repo';
import { buildRunPayload } from '@/lib/run-service';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const run = await getRunForUser(id, user.id);
    if (!run) throw new ApiError(404, 'NOT_FOUND', 'Hearing not found.');
    if (run.status !== 'queued' && run.status !== 'running') {
      throw new ApiError(409, 'NOT_CANCELLABLE', 'This hearing has already ended.');
    }
    const cancelled = await cancelRun(run.id, user.id, 'cancelled_by_user');
    if (!cancelled) throw new ApiError(409, 'NOT_CANCELLABLE', 'This hearing ended before it could be cancelled.');
    const fresh = (await getRunForUser(id, user.id))!;
    return json(await buildRunPayload(fresh, user.id));
  } catch (err) {
    return handleRouteError(err);
  }
}
