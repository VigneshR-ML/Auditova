import { requireUser } from '@/lib/auth/guards';
import { setDevPlan } from '@/lib/billing/sync';
import { devBillingEnabled } from '@/lib/env';
import { ApiError, assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { recordEvent } from '@/lib/pipeline/runner';
import { publicQuota } from '@/lib/run-service';
import { devPlanSchema } from '@/lib/schemas';
import { getQuotaSnapshot } from '@/lib/usage';

/**
 * Local/staging only: switch the signed-in user's plan without payment.
 * Disabled unless ALLOW_DEV_BILLING=true AND NODE_ENV !== 'production'.
 */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    if (!devBillingEnabled()) throw new ApiError(404, 'NOT_FOUND', 'Not found.');
    const user = await requireUser();
    const body = await parseJsonBody(req, devPlanSchema);
    await setDevPlan(user.id, body.plan);
    await recordEvent('dev_plan_switched', user.id, { plan: body.plan });
    const quota = await getQuotaSnapshot(user.id);
    return json({ ok: true, plan: quota.plan, quota: publicQuota(quota) });
  } catch (err) {
    return handleRouteError(err);
  }
}
