import { requireUser } from '@/lib/auth/guards';
import { setCaseArchived } from '@/lib/case-service';
import { ApiError, assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { archiveCaseSchema } from '@/lib/schemas';

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const body = await parseJsonBody(req, archiveCaseSchema);
    const updated = await setCaseArchived(user.id, id, body.archived);
    if (!updated) throw new ApiError(404, 'NOT_FOUND', 'Case not found.');
    return json({ ok: true, archived: body.archived, case: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}
