// Subscription state synchronisation: Paddle webhooks → local entitlement, plus
// the local-only developer plan switcher.

import { queryOne, withTransaction } from '@/lib/db';
import { isPlanId } from '@/lib/plans';
import type { PlanId } from '@/lib/types';
import {
  creditPackForPriceId,
  normalizeSubscription,
  planForPriceId,
  type PaddleSubscriptionData,
} from './paddle';

export interface PaddleEventPayload {
  event_id?: string;
  event_type?: string;
  notification_id?: string;
  occurred_at?: string;
  data?: unknown;
}

export interface WebhookOutcome {
  duplicate: boolean;
  processed: boolean;
  type: string;
  detail?: string;
}

interface PaddleTransactionData {
  id?: string;
  status?: string;
  customer_id?: string;
  custom_data?: Record<string, unknown> | null;
  items?: { price?: { id?: string }; quantity?: number }[];
}

async function applyCreditTransaction(data: PaddleTransactionData): Promise<string> {
  if (!data?.id) return 'missing transaction id';
  const userId = typeof data.custom_data?.user_id === 'string' ? data.custom_data.user_id : null;
  const packFromCustom = Number(data.custom_data?.credit_pack);
  const priceId = data.items?.[0]?.price?.id ?? null;
  const credits = packFromCustom === 3 || packFromCustom === 10 ? packFromCustom : creditPackForPriceId(priceId);
  if (!userId || !credits) return 'not a credit purchase';
  const owner = await queryOne<{ id: string }>('select id from users where id = $1', [userId]);
  if (!owner) return 'no local user matches this transaction';
  await withTransaction(async (client) => {
    const exists = await client.query(
      `select 1 from usage_events where kind = 'credit_grant' and metadata->>'transaction_id' = $1 limit 1`,
      [data.id],
    );
    if (exists.rows[0]) return;
    await client.query(
      `insert into usage_events (user_id, kind, quantity, metadata) values ($1, 'credit_grant', $2, $3::jsonb)`,
      [userId, credits, JSON.stringify({ source: 'paddle', transaction_id: data.id, credits })],
    );
  });
  return `granted ${credits} credits`;
}

export async function applySubscriptionEvent(
  data: PaddleSubscriptionData,
): Promise<{ applied: boolean; userId?: string; plan?: PlanId; status?: string; reason?: string }> {
  if (!data || typeof data.id !== 'string') return { applied: false, reason: 'missing subscription id' };
  const sub = normalizeSubscription(data);

  let userId = sub.userId;
  if (!userId && sub.customerId) {
    const row = await queryOne<{ user_id: string }>(`select user_id from billing_customers where paddle_customer_id = $1`, [sub.customerId]);
    userId = row?.user_id ?? null;
  }
  if (!userId) {
    const row = await queryOne<{ user_id: string }>(`select user_id from subscriptions where paddle_subscription_id = $1`, [sub.paddleSubscriptionId]);
    userId = row?.user_id ?? null;
  }
  if (!userId) {
    return { applied: false, reason: 'no local user matches this subscription' };
  }
  // `custom_data.user_id` is a well-formed UUID but the account may have been
  // deleted since checkout — never let that 500 the webhook in a retry loop.
  const owner = await queryOne<{ id: string }>(`select id from users where id = $1`, [userId]);
  if (!owner) {
    return { applied: false, reason: 'no local user matches this subscription' };
  }
  const existing = await queryOne<{ plan: PlanId }>(`select plan from subscriptions where user_id = $1`, [userId]);
  const plan = planForPriceId(sub.priceId) ?? sub.planHint ?? existing?.plan ?? 'free';

  const periodStart = sub.periodStart && !Number.isNaN(Date.parse(sub.periodStart)) ? sub.periodStart : null;
  const periodEnd = sub.periodEnd && !Number.isNaN(Date.parse(sub.periodEnd)) ? sub.periodEnd : null;

  await withTransaction(async (client) => {
    if (sub.customerId) {
      await client.query(
        `insert into billing_customers (user_id, paddle_customer_id) values ($1, $2)
         on conflict (user_id) do update set paddle_customer_id = excluded.paddle_customer_id`,
        [userId, sub.customerId],
      );
    }
    await client.query(
      `insert into subscriptions
         (user_id, plan, status, billing_provider, paddle_subscription_id, paddle_customer_id, price_id,
          current_period_start, current_period_end, cancel_at_period_end)
       values ($1, $2, $3, 'paddle', $4, $5, $6, $7, $8, $9)
       on conflict (user_id) do update set
         plan = excluded.plan,
         status = excluded.status,
         billing_provider = 'paddle',
         paddle_subscription_id = excluded.paddle_subscription_id,
         paddle_customer_id = coalesce(excluded.paddle_customer_id, subscriptions.paddle_customer_id),
         price_id = excluded.price_id,
         current_period_start = coalesce(excluded.current_period_start, subscriptions.current_period_start),
         current_period_end = coalesce(excluded.current_period_end, subscriptions.current_period_end),
         cancel_at_period_end = excluded.cancel_at_period_end,
         updated_at = now()`,
      [userId, plan, sub.status, sub.paddleSubscriptionId, sub.customerId, sub.priceId, periodStart, periodEnd, sub.cancelAtPeriodEnd],
    );
  });

  return { applied: true, userId, plan, status: sub.status };
}

/** Idempotently record and process a verified Paddle webhook event. */
export async function recordAndProcessPaddleEvent(event: PaddleEventPayload): Promise<WebhookOutcome> {
  const type = typeof event.event_type === 'string' ? event.event_type : 'unknown';
  const id =
    (typeof event.event_id === 'string' && event.event_id) ||
    (typeof event.notification_id === 'string' && event.notification_id) ||
    null;
  if (!id) throw new Error('Webhook event is missing event_id');
  const eventId = `${type}:${id}`.slice(0, 200);

  const inserted = await queryOne<{ id: string }>(
    `insert into webhook_events (id, provider, type, payload) values ($1, 'paddle', $2, $3::jsonb)
     on conflict (id) do nothing returning id`,
    [eventId, type, JSON.stringify(event)],
  );

  if (!inserted) {
    const existing = await queryOne<{ processed_at: string | null }>(`select processed_at from webhook_events where id = $1`, [eventId]);
    if (existing?.processed_at) return { duplicate: true, processed: true, type };
    // Unprocessed duplicate: fall through and retry processing.
  }

  let detail = '';
  if (type.startsWith('subscription.')) {
    const res = await applySubscriptionEvent(event.data as PaddleSubscriptionData);
    detail = res.applied ? `applied ${res.plan ?? ''}` : res.reason ?? 'not applied';
  } else if (type.startsWith('transaction.')) {
    detail = type === 'transaction.completed' || type === 'transaction.paid'
      ? await applyCreditTransaction(event.data as PaddleTransactionData)
      : 'recorded';
  } else {
    detail = 'ignored';
  }

  await queryOne(`update webhook_events set processed_at = now() where id = $1`, [eventId]);
  return { duplicate: false, processed: true, type, detail };
}

/** Local/staging only: switch a user's plan without payment. */
export async function setDevPlan(userId: string, plan: PlanId): Promise<void> {
  if (!isPlanId(plan)) throw new Error('Invalid plan');
  const end = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await withTransaction(async (client) => {
    if (plan === 'free') {
      await client.query(
        `insert into subscriptions (user_id, plan, status, billing_provider, current_period_start, current_period_end, cancel_at_period_end)
         values ($1, 'free', 'active', 'dev', now(), $2, false)
         on conflict (user_id) do update set plan = 'free', status = 'active', billing_provider = 'dev',
           paddle_subscription_id = null, price_id = null, cancel_at_period_end = false,
           current_period_start = null, current_period_end = null, updated_at = now()`,
        [userId, end],
      );
      return;
    }
    await client.query(
      `insert into subscriptions (user_id, plan, status, billing_provider, current_period_start, current_period_end, cancel_at_period_end)
       values ($1, $2, 'active', 'dev', now(), $3, false)
       on conflict (user_id) do update set plan = excluded.plan, status = 'active', billing_provider = 'dev',
         paddle_subscription_id = null, price_id = null, cancel_at_period_end = false,
         current_period_start = now(), current_period_end = excluded.current_period_end, updated_at = now()`,
      [userId, plan, end],
    );
  });
}
