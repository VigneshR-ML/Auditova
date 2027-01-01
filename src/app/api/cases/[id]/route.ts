import { requireUser } from '@/lib/auth/guards';
import { listRunsForCase, setCaseArchived, updateCase } from '@/lib/case-service';
import { ApiError, assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { getCaseForUser } from '@/lib/repo';
import { patchCaseSchema } from '@/lib/schemas';

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const found = await getCaseForUser(id, user.id, true);
    if (!found) throw new ApiError(404, 'NOT_FOUND', 'Case not found.');
    const runs = await listRunsForCase(id, user.id);
    return json({ case: found, runs });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(req: Request, ctx: Ctx) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const body = await parseJsonBody(req, patchCaseSchema);
    if (Object.keys(body).length === 0) throw new ApiError(400, 'EMPTY_UPDATE', 'No changes were supplied.');
    const updated = await updateCase(user.id, id, body);
    if (!updated) throw new ApiError(404, 'NOT_FOUND', 'Case not found or archived.');
    return json({ case: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}

/** Deleting a case archives it (keeps the docket history, hides it from the active list). */
export async function DELETE(req: Request, ctx: Ctx) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const archived = await setCaseArchived(user.id, id, true);
    if (!archived) throw new ApiError(404, 'NOT_FOUND', 'Case not found.');
    return json({ ok: true, archived: true, case: archived });
  } catch (err) {
    return handleRouteError(err);
  }
}
