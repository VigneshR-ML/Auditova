import { requireVerifiedUser } from '@/lib/auth/guards';
import { assertSameOrigin, handleRouteError, json } from '@/lib/http';
import { advanceRun, createAuditRun } from '@/lib/pipeline/runner';
import { enforceRateLimit } from '@/lib/ratelimit';
import { notifyRunCompleteOnce, scheduleBackground } from '@/lib/run-service';

type Ctx = { params: Promise<{ id: string }> };

/** Open a new hearing (audit run) for a case. Charges one audit credit up front. */
export async function POST(req: Request, ctx: Ctx) {
  try {
    assertSameOrigin(req);
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;
    await enforceRateLimit(`audit:start:${user.id}`, 30, 3600, 'You have started a lot of hearings in the last hour. Try again later.');
    const run = await createAuditRun(user.id, id);
    // Kick off the first step right after the response; the client polls /tick for the rest.
    scheduleBackground(async () => {
      const next = await advanceRun(run.id, { maxSteps: 1 });
      if (next?.status === 'completed') await notifyRunCompleteOnce(next);
    });
    return json({ run }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
