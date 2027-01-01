import { requireVerifiedUser } from '@/lib/auth/guards';
import { applyRoundAnswers, openRoundOf } from '@/lib/grilling/engine';
import { getGrillSession, saveGrillSession, toGrillView } from '@/lib/grilling/store';
import { ApiError, assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';
import { grillAnswersSchema } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ id: string }> };

/** Answer the open frontier round; resolves decisions, spawns follow-ups, opens the next round or compiles the brief. */
export async function POST(req: Request, ctx: Ctx) {
  try {
    assertSameOrigin(req);
    const user = await requireVerifiedUser();
    const { id } = await ctx.params;
    await enforceRateLimit(`grill:answer:${user.id}`, 240, 3600, 'You have submitted a lot of grill answers in the last hour. Try again later.');
    const body = await parseJsonBody(req, grillAnswersSchema);
    const rec = await getGrillSession(id, user.id);
    if (!rec) throw new ApiError(404, 'NOT_FOUND', 'Grill session not found.');
    if (rec.status === 'abandoned') throw new ApiError(409, 'GRILL_ABANDONED', 'This grilling session was abandoned. Start a new one.');
    if (rec.status === 'complete' || !openRoundOf(rec.rounds)) {
      throw new ApiError(409, 'GRILL_COMPLETE', 'Every question in this grilling session is already settled.');
    }

    const result = applyRoundAnswers(rec.tree, rec.rounds, rec.answers, body.answers, rec.idea_text);
    rec.tree = result.tree;
    rec.rounds = result.rounds;
    rec.answers = result.answers;
    if (result.completed) {
      rec.brief = result.brief;
      rec.status = 'complete';
      rec.completed_at = new Date().toISOString();
    }
    const saved = await saveGrillSession(rec);
    return json({ session: toGrillView(saved) });
  } catch (err) {
    return handleRouteError(err);
  }
}
