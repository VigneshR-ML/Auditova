import { requireUser } from '@/lib/auth/guards';
import { BillingNotConfiguredError, createCreditCheckoutTransaction, getPaddleConfig } from '@/lib/billing/paddle';
import { queryOne } from '@/lib/db';
import { ApiError, assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { recordEvent } from '@/lib/pipeline/runner';
import { creditCheckoutSchema } from '@/lib/schemas';

export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const body = await parseJsonBody(req, creditCheckoutSchema);
    const cfg = getPaddleConfig();
    if (!cfg) throw new BillingNotConfiguredError();
    const customer = await queryOne<{ paddle_customer_id: string }>(
      `select paddle_customer_id from billing_customers where user_id = $1`,
      [user.id],
    );
    if (!customer?.paddle_customer_id) {
      throw new ApiError(409, 'SUBSCRIPTION_REQUIRED', 'Subscribe to a paid plan before buying extra hearing credits.');
    }
    const { url, transactionId } = await createCreditCheckoutTransaction({
      userId: user.id,
      credits: body.credits,
      customerId: customer.paddle_customer_id,
    });
    await recordEvent('credit_checkout_created', user.id, { credits: body.credits, transaction_id: transactionId });
    return json({ url, transaction_id: transactionId });
  } catch (err) {
    return handleRouteError(err);
  }
}
