import { requireVerifiedUser } from '@/lib/auth/guards';
import { createGrillSession, toGrillView } from '@/lib/grilling/store';
import { assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';
import { grillIdeaSchema } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

/** Start a grilling session: map the raw pitch into the decision tree and open round 1. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireVerifiedUser();
    await enforceRateLimit(`grill:create:${user.id}`, 40, 3600, 'You have started a lot of grilling sessions in the last hour. Try again later.');
    const body = await parseJsonBody(req, grillIdeaSchema);
    const rec = await createGrillSession(user.id, body.idea);
    return json({ session: toGrillView(rec) }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
