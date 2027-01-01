import { requireUser, requireVerifiedUser } from '@/lib/auth/guards';
import { createCase, summarizeCase } from '@/lib/case-service';
import { assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';
import { listCasesForUser } from '@/lib/repo';
import { caseFieldsSchema } from '@/lib/schemas';

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const includeArchived = new URL(req.url).searchParams.get('archived') === '1';
    const rows = await listCasesForUser(user.id, includeArchived);
    return json({
      cases: rows.map((r) => summarizeCase(r.case, r.latest_run ?? null, r.latest_run?.report_summary ?? null)),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireVerifiedUser();
    await enforceRateLimit(`case:create:${user.id}`, 30, 3600, 'You have opened a lot of cases in the last hour. Try again later.');
    const body = await parseJsonBody(req, caseFieldsSchema);
    const created = await createCase(user.id, body);
    return json({ case: created }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
