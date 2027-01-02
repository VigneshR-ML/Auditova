// Entitlements + metered quota. One source of truth for "what plan is this user
// on right now" and "how many audits have they used this period".

import type { PoolClient } from 'pg';
import { getPool, queryOne } from '@/lib/db';
import { getPlan, type PlanLimits } from '@/lib/plans';
import { billingConfigured } from '@/lib/billing/paddle';
import { devBillingEnabled } from '@/lib/env';
import type { BillingState, PlanId } from '@/lib/types';

export const FREE_GLOBAL_HEARINGS_PER_MONTH = 50;

type SubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'canceled' | 'paused';

export interface RawSubscription {
  user_id: string;
  plan: PlanId;
  status: SubscriptionStatus;
  billing_provider: string | null;
  paddle_subscription_id: string | null;
  paddle_customer_id: string | null;
  price_id: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
}

interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: any[] }>;
}

function toIso(value: unknown): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function effectivePlan(sub: RawSubscription | null, now = Date.now()): PlanId {
  if (!sub) return 'free';
  if (sub.plan !== 'pro' && sub.plan !== 'ultra') return 'free';
  if (sub.status === 'active' || sub.status === 'trialing' || sub.status === 'past_due') return sub.plan;
  // Cancelled subscriptions keep paid access until the end of the paid period.
  if (sub.status === 'canceled' && sub.current_period_end && Date.parse(sub.current_period_end) > now) return sub.plan;
  return 'free';
}

async function loadSubscription(q: Queryable, userId: string, lock = false): Promise<RawSubscription | null> {
  const res = await q.query(
    `select user_id, plan, status, billing_provider, paddle_subscription_id, paddle_customer_id, price_id,
            current_period_start, current_period_end, cancel_at_period_end
       from subscriptions where user_id = $1 ${lock ? 'for update' : ''}`,
    [userId],
  );
  const row = res.rows[0];
  if (!row) return null;
  return {
    user_id: row.user_id,
    plan: row.plan,
    status: row.status,
    billing_provider: row.billing_provider ?? null,
    paddle_subscription_id: row.paddle_subscription_id ?? null,
    paddle_customer_id: row.paddle_customer_id ?? null,
    price_id: row.price_id ?? null,
    current_period_start: toIso(row.current_period_start),
    current_period_end: toIso(row.current_period_end),
    cancel_at_period_end: Boolean(row.cancel_at_period_end),
  };
}

function toBillingState(sub: RawSubscription | null): BillingState {
  const plan = effectivePlan(sub);
  return {
    plan,
    status: sub?.status ?? 'active',
    current_period_start: sub?.current_period_start ?? null,
    current_period_end: sub?.current_period_end ?? null,
    cancel_at_period_end: Boolean(sub?.cancel_at_period_end),
    paddle_subscription_id: sub?.paddle_subscription_id ?? null,
    has_billing_account: Boolean(sub?.paddle_customer_id),
    billing_configured: billingConfigured(),
    dev_billing: devBillingEnabled(),
  };
}

export async function getBillingState(userId: string): Promise<BillingState> {
  const sub = await loadSubscription(getPool() as unknown as Queryable, userId);
  return toBillingState(sub);
}

export function currentUsagePeriod(billing: BillingState, now = new Date()): { start: Date; end: Date; source: 'billing' | 'calendar' } {
  if (
    billing.plan !== 'free' &&
    billing.current_period_start &&
    billing.current_period_end &&
    (billing.status === 'active' || billing.status === 'trialing' || billing.status === 'past_due' || billing.status === 'canceled')
  ) {
    const start = new Date(billing.current_period_start);
    const end = new Date(billing.current_period_end);
    if (!Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end > start) {
      return { start, end, source: 'billing' };
    }
  }
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
  return { start, end, source: 'calendar' };
}

async function usedAudits(q: Queryable, userId: string, start: Date, end: Date): Promise<number> {
  const res = await q.query(
    `select coalesce(sum(case when kind = 'audit_started' then quantity when kind = 'audit_refund' then -quantity else 0 end), 0) as used
       from usage_events
      where user_id = $1 and kind in ('audit_started', 'audit_refund')
        and created_at >= $2 and created_at < $3`,
    [userId, start.toISOString(), end.toISOString()],
  );
  const used = Number(res.rows[0]?.used ?? 0);
  return Math.max(0, Math.round(used));
}

async function usedGlobalFreeAudits(q: Queryable, start: Date, end: Date): Promise<number> {
  const res = await q.query(
    `select coalesce(sum(case when kind = 'audit_started' and metadata->>'plan' = 'free' then quantity
                              when kind = 'audit_refund' and metadata->>'plan' = 'free' then -quantity
                              else 0 end), 0) as used
       from usage_events
      where kind in ('audit_started', 'audit_refund')
        and created_at >= $1 and created_at < $2`,
    [start.toISOString(), end.toISOString()],
  );
  return Math.max(0, Math.round(Number(res.rows[0]?.used ?? 0)));
}

async function creditBalance(q: Queryable, userId: string): Promise<number> {
  const res = await q.query(
    `select coalesce(sum(quantity), 0) as balance
       from usage_events
      where user_id = $1 and kind in ('credit_grant', 'credit_debit', 'credit_refund')`,
    [userId],
  );
  return Math.max(0, Math.round(Number(res.rows[0]?.balance ?? 0)));
}

async function activeCaseCount(q: Queryable, userId: string): Promise<number> {
  const res = await q.query(`select count(*)::int as n from cases where user_id = $1 and archived_at is null`, [userId]);
  return Number(res.rows[0]?.n ?? 0);
}

export interface QuotaSnapshot {
  plan: PlanId;
  limits: PlanLimits;
  billing: BillingState;
  periodStart: string;
  periodEnd: string;
  periodSource: 'billing' | 'calendar';
  auditsUsed: number;
  auditsLimit: number;
  auditsRemaining: number;
  creditBalance: number;
  globalFreeUsed: number;
  globalFreeLimit: number;
  globalFreeRemaining: number;
  activeCases: number;
  maxActiveCases: number;
  canCreateCase: boolean;
  canRunAudit: boolean;
}

async function computeSnapshot(q: Queryable, userId: string, lock: boolean): Promise<QuotaSnapshot> {
  const sub = await loadSubscription(q, userId, lock);
  const billing = toBillingState(sub);
  const limits = getPlan(billing.plan);
  const period = currentUsagePeriod(billing);
  const used = await usedAudits(q, userId, period.start, period.end);
  const credits = await creditBalance(q, userId);
  const globalFreeUsed = billing.plan === 'free' ? await usedGlobalFreeAudits(q, period.start, period.end) : 0;
  const active = await activeCaseCount(q, userId);
  return {
    plan: billing.plan,
    limits,
    billing,
    periodStart: period.start.toISOString(),
    periodEnd: period.end.toISOString(),
    periodSource: period.source,
    auditsUsed: used,
    auditsLimit: limits.auditsPerMonth,
    auditsRemaining: Math.max(0, limits.auditsPerMonth - used),
    creditBalance: credits,
    globalFreeUsed,
    globalFreeLimit: FREE_GLOBAL_HEARINGS_PER_MONTH,
    globalFreeRemaining: Math.max(0, FREE_GLOBAL_HEARINGS_PER_MONTH - globalFreeUsed),
    activeCases: active,
    maxActiveCases: limits.maxActiveCases,
    canCreateCase: active < limits.maxActiveCases,
    canRunAudit:
      (used < limits.auditsPerMonth || credits > 0) &&
      (billing.plan !== 'free' || globalFreeUsed < FREE_GLOBAL_HEARINGS_PER_MONTH),
  };
}

export async function getQuotaSnapshot(userId: string, q?: Queryable): Promise<QuotaSnapshot> {
  return computeSnapshot(q ?? (getPool() as unknown as Queryable), userId, false);
}

/** Take the per-user advisory lock and return the current snapshot. Call inside a transaction. */
export async function lockQuota(client: PoolClient, userId: string): Promise<QuotaSnapshot> {
  await client.query(`select pg_advisory_xact_lock(hashtext($1))`, [`quota:${userId}`]);
  // Serialize the global free-pilot check as well as the per-user check so
  // concurrent signups cannot both consume the final free slot.
  await client.query(`select pg_advisory_xact_lock(hashtext($1))`, ['global-free-hearing-quota']);
  return computeSnapshot(client, userId, true);
}

export async function chargeAudit(
  client: PoolClient,
  userId: string,
  runId: string,
  plan: PlanId,
  useCredit = false,
): Promise<void> {
  await client.query(
    `insert into usage_events (user_id, run_id, kind, quantity, metadata) values ($1, $2, 'audit_started', 1, $3::jsonb)`,
    [userId, runId, JSON.stringify({ plan, use_credit: useCredit })],
  );
  if (useCredit) {
    await client.query(
      `insert into usage_events (user_id, run_id, kind, quantity, metadata) values ($1, $2, 'credit_debit', -1, $3::jsonb)`,
      [userId, runId, JSON.stringify({ plan, reason: 'audit_started' })],
    );
  }
}

/** Idempotent refund of one audit credit (used when a run fails or is cancelled). */
export async function refundAuditQuota(runId: string, userId: string, reason: string): Promise<boolean> {
  const started = await queryOne<{ plan: PlanId; use_credit: boolean }>(
    `select coalesce(metadata->>'plan', 'free') as plan,
            coalesce(metadata->>'use_credit', 'false')::boolean as use_credit
       from usage_events where run_id = $1 and kind = 'audit_started' limit 1`,
    [runId],
  );
  const row = await queryOne<{ id: string }>(
    `insert into usage_events (user_id, run_id, kind, quantity, metadata)
     select $1, $2, 'audit_refund', 1, $3::jsonb
      where exists (select 1 from usage_events where run_id = $2 and kind = 'audit_started')
        and not exists (select 1 from usage_events where run_id = $2 and kind = 'audit_refund')
     returning id::text as id`,
    [userId, runId, JSON.stringify({ reason, plan: started?.plan ?? 'free' })],
  );
  if (row) {
    if (started?.use_credit) {
      await queryOne(
        `insert into usage_events (user_id, run_id, kind, quantity, metadata)
         values ($1, $2, 'credit_refund', 1, $3::jsonb)`,
        [userId, runId, JSON.stringify({ reason })],
      );
    }
  }
  return Boolean(row);
}
