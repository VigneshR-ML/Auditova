import { requireUser } from '@/lib/auth/guards';
import { BillingNotConfiguredError, billingConfigured, createCheckoutTransaction } from '@/lib/billing/paddle';
import { queryOne } from '@/lib/db';
import { ApiError, assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { recordEvent } from '@/lib/pipeline/runner';
import { checkoutSchema } from '@/lib/schemas';
import { getQuotaSnapshot } from '@/lib/usage';

/** Create a Paddle hosted-checkout transaction for a Pro/Ultra subscription. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const body = await parseJsonBody(req, checkoutSchema);
    if (!billingConfigured()) {
      throw new BillingNotConfiguredError(
        'Card checkout is not configured on this deployment yet. Add Paddle keys to enable it.',
      );
    }
    const quota = await getQuotaSnapshot(user.id);
    if (quota.plan === body.plan && (quota.billing.status === 'active' || quota.billing.status === 'trialing')) {
      throw new ApiError(409, 'ALREADY_ON_PLAN', `You are already on the ${body.plan === 'pro' ? 'Pro' : 'Ultra'} plan.`);
    }
    const customer = await queryOne<{ paddle_customer_id: string }>(
      `select paddle_customer_id from billing_customers where user_id = $1`,
      [user.id],
    );
    const { url, transactionId } = await createCheckoutTransaction({
      userId: user.id,
      plan: body.plan,
      customerId: customer?.paddle_customer_id ?? null,
    });
    await recordEvent('checkout_created', user.id, { plan: body.plan, transaction_id: transactionId });
    return json({ url, transaction_id: transactionId });
  } catch (err) {
    return handleRouteError(err);
  }
}
