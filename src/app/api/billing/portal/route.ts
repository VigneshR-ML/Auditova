import { requireUser } from '@/lib/auth/guards';
import { BillingNotConfiguredError, billingConfigured, createPortalSession } from '@/lib/billing/paddle';
import { queryOne } from '@/lib/db';
import { ApiError, assertSameOrigin, handleRouteError, json } from '@/lib/http';

/** Open Paddle's customer portal so a subscriber can update payment or cancel. */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    if (!billingConfigured()) {
      throw new BillingNotConfiguredError('Billing is not configured on this deployment yet.');
    }
    const customer = await queryOne<{ paddle_customer_id: string }>(
      `select paddle_customer_id from billing_customers where user_id = $1`,
      [user.id],
    );
    if (!customer?.paddle_customer_id) {
      throw new ApiError(409, 'NO_BILLING_ACCOUNT', 'There is no billing account to manage yet. Subscribe first to open the portal.');
    }
    const { url } = await createPortalSession(customer.paddle_customer_id);
    return json({ url });
  } catch (err) {
    return handleRouteError(err);
  }
}
