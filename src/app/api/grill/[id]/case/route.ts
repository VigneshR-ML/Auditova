import { requireVerifiedUser } from '@/lib/auth/guards';
import { createCase } from '@/lib/case-service';
import { briefToCaseInput } from '@/lib/grilling/brief';
import { getGrillSession, saveGrillSession, toGrillView } from '@/lib/grilling/store';
import { ApiError, assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { advanceRun, createAuditRun, RunError } from '@/lib/pipeline/runner';
import { enforceRateLimit } from '@/lib/ratelimit';
import { getCaseForUser } from '@/lib/repo';
import { notifyRunCompleteOnce, scheduleBackground } from '@/lib/run-service';
import { grillCaseSchema } from '@/lib/schemas';
import { getQuotaSnapshot } from '@/lib/usage';
import type { RunRecord } from '@/lib/types';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** File the grilled brief as a case (optionally opening the hearing immediately). */
export async function POST(req: Request, ctx: Ctx) {
  try {
    assertSameOrigin(req);
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;
    await enforceRateLimit(`grill:file:${user.id}`, 30, 3600, 'You have filed a lot of cases in the last hour. Try again later.');
    const body = await parseJsonBody(req, grillCaseSchema);
    const rec = await getGrillSession(id, user.id);
    if (!rec) throw new ApiError(404, 'NOT_FOUND', 'Grill session not found.');
    if (rec.status === 'abandoned') throw new ApiError(409, 'GRILL_ABANDONED', 'This grilling session was abandoned. Start a new one.');
    if (rec.status !== 'complete' || !rec.brief) {
      throw new ApiError(409, 'GRILL_INCOMPLETE', 'Finish every grilling round before filing this case.');
    }

    if (rec.case_id) {
      const existing = await getCaseForUser(rec.case_id, user.id, true);
      if (existing) {
        return json({ case: existing, run: null, session: toGrillView(rec), already_filed: true }, 200);
      }
    }

    const quota = await getQuotaSnapshot(user.id);
    const input = briefToCaseInput(rec.brief, rec.idea_text);
    input.links = input.links.slice(0, quota.limits.maxLinks);
    const created = await createCase(user.id, input);
    rec.case_id = created.id;
    const saved = await saveGrillSession(rec);

    let run: RunRecord | null = null;
    let hearingError: string | null = null;
    if (body.start_hearing) {
      try {
        run = await createAuditRun(user.id, created.id);
        const started = run;
        scheduleBackground(async () => {
          const next = await advanceRun(started.id, { maxSteps: 1 });
          if (next?.status === 'completed') await notifyRunCompleteOnce(next);
        });
      } catch (err) {
        if (err instanceof RunError) hearingError = err.message;
        else throw err;
      }
    }

    return json(
      {
        case: created,
        run,
        session: toGrillView(saved),
        already_filed: false,
        ...(hearingError ? { hearing_error: hearingError } : {}),
      },
      201,
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
