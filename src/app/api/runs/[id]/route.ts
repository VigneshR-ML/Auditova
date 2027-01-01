import { requireUser } from '@/lib/auth/guards';
import { ApiError, handleRouteError, json } from '@/lib/http';
import { getRunForUser } from '@/lib/repo';
import { buildRunPayload } from '@/lib/run-service';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const run = await getRunForUser(id, user.id);
    if (!run) throw new ApiError(404, 'NOT_FOUND', 'Hearing not found.');
    return json(await buildRunPayload(run, user.id));
  } catch (err) {
    return handleRouteError(err);
  }
}
