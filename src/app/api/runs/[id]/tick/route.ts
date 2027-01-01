import { requireUser } from '@/lib/auth/guards';
import { ApiError, assertSameOrigin, handleRouteError, json } from '@/lib/http';
import { advanceRun } from '@/lib/pipeline/runner';
import { getRunForUser } from '@/lib/repo';
import { buildRunPayload, notifyRunCompleteOnce } from '@/lib/run-service';

type Ctx = { params: Promise<{ id: string }> };

export const maxDuration = 60;

/**
 * Advance the caller's own hearing by one step and return the fresh state.
 * The client polls this while the run is active; the DB lease makes
 * concurrent ticks (other tabs, cron) safe.
 */
export async function POST(req: Request, ctx: Ctx) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const existing = await getRunForUser(id, user.id);
    if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Hearing not found.');
    if (existing.status === 'queued' || existing.status === 'running') {
      const updated = await advanceRun(existing.id, { maxSteps: 1 });
      if (updated?.status === 'completed') await notifyRunCompleteOnce(updated);
    }
    const run = (await getRunForUser(id, user.id)) ?? existing;
    return json(await buildRunPayload(run, user.id));
  } catch (err) {
    return handleRouteError(err);
  }
}
