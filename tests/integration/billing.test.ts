import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from 'vitest';

vi.mock('next/headers', async () => {
  const { cookieJar } = await import('./helpers');
  return {
    cookies: async () => ({
      get: (name: string) => (name === 'auditova_session' && cookieJar.token ? { name, value: cookieJar.token } : undefined),
    }),
  };
});

import { createHmac } from 'node:crypto';
import { closeDb, execute, query, queryOne } from '@/lib/db';
import { getQuotaSnapshot } from '@/lib/usage';
import { applySubscriptionEvent } from '@/lib/billing/sync';
import { POST as webhookRoute } from '@/app/api/billing/webhook/route';
import { POST as devPlanRoute } from '@/app/api/billing/dev-plan/route';
import { POST as checkoutRoute } from '@/app/api/billing/checkout/route';
import { POST as portalRoute } from '@/app/api/billing/portal/route';
import {
  APP_ORIGIN,
  authAs,
  createTestUser,
  jsonRequest,
  readJson,
  resetDb,
  setSubscription,
  type ErrorLike,
  type TestUser,
} from './helpers';

const PADDLE_KEYS = [
  'PADDLE_API_KEY',
  'PADDLE_WEBHOOK_SECRET',
  'PADDLE_ENV',
  'PADDLE_PRICE_PRO',
  'PADDLE_PRICE_ULTRA',
] as const;

const ORIGINAL_ENV: Record<string, string | undefined> = Object.fromEntries(
  [...PADDLE_KEYS, 'ALLOW_DEV_BILLING', 'NODE_ENV'].map((k) => [k, process.env[k]]),
);

const TEST_PADDLE = {
  PADDLE_API_KEY: 'pdl_sdbx_apikey_integration',
  PADDLE_WEBHOOK_SECRET: 'pdl_ntfset_integration_secret',
  PADDLE_PRICE_PRO: 'pri_pro_integration',
  PADDLE_PRICE_ULTRA: 'pri_ultra_integration',
} as const;

function setEnv(values: Partial<Record<(typeof PADDLE_KEYS)[number], string>>): void {
  for (const k of PADDLE_KEYS) {
    const v = values[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function restoreEnv(): void {
  for (const [k, v] of Object.entries(ORIGINAL_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

function signWebhook(rawBody: string, secret: string, ts = Math.floor(Date.now() / 1000)): string {
  const h1 = createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex');
  return `ts=${ts};h1=${h1}`;
}

function webhookRequest(
  event: unknown,
  opts: { rawBody?: string; header?: string | null; ts?: number } = {},
): Request {
  const rawBody = opts.rawBody ?? JSON.stringify(event);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (opts.header !== null) {
    headers['paddle-signature'] = opts.header ?? signWebhook(rawBody, TEST_PADDLE.PADDLE_WEBHOOK_SECRET, opts.ts);
  }
  return new Request(`${APP_ORIGIN}/api/billing/webhook`, { method: 'POST', headers, body: rawBody });
}

function subscriptionData(
  userId: string,
  overrides: {
    id?: string;
    status?: string;
    customerId?: string;
    priceId?: string;
    periodStart?: string;
    periodEnd?: string;
    planHint?: string;
    scheduledAction?: string;
    omitCustomData?: boolean;
  } = {},
) {
  const data: Record<string, unknown> = {
    id: overrides.id ?? 'sub_01integration',
    status: overrides.status ?? 'active',
    customer_id: overrides.customerId ?? 'ctm_01integration',
    items: [{ price: { id: overrides.priceId ?? TEST_PADDLE.PADDLE_PRICE_PRO }, quantity: 1 }],
    current_billing_period: {
      starts_at: overrides.periodStart ?? new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
      ends_at: overrides.periodEnd ?? new Date(Date.now() + 29 * 24 * 3600 * 1000).toISOString(),
    },
  };
  if (!overrides.omitCustomData) {
    data.custom_data = { user_id: userId, ...(overrides.planHint ? { plan: overrides.planHint } : {}) };
  }
  if (overrides.scheduledAction) data.scheduled_change = { action: overrides.scheduledAction };
  return data;
}

function subscriptionEvent(eventId: string, type: string, data: Record<string, unknown>) {
  return { event_id: eventId, event_type: type, occurred_at: new Date().toISOString(), data };
}

describe('Paddle webhook', () => {
  let user: TestUser;

  beforeAll(async () => {
    await resetDb();
  });

  beforeEach(() => {
    setEnv(TEST_PADDLE);
  });

  afterEach(() => {
    restoreEnv();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('returns 503 WEBHOOK_NOT_CONFIGURED without an API key or webhook secret', async () => {
    const event = subscriptionEvent('evt_unconfigured', 'subscription.activated', subscriptionData('00000000-0000-0000-0000-000000000000'));
    setEnv({});
    let res = await webhookRoute(webhookRequest(event, { rawBody: JSON.stringify(event), header: 'ts=1;h1=abc' }));
    expect(res.status).toBe(503);
    expect((await readJson<ErrorLike>(res)).error.code).toBe('WEBHOOK_NOT_CONFIGURED');

    setEnv({ PADDLE_API_KEY: TEST_PADDLE.PADDLE_API_KEY });
    res = await webhookRoute(webhookRequest(event, { rawBody: JSON.stringify(event), header: 'ts=1;h1=abc' }));
    expect(res.status).toBe(503);
    expect((await readJson<ErrorLike>(res)).error.code).toBe('WEBHOOK_NOT_CONFIGURED');
  });

  it('rejects missing, malformed, stale and mismatched signatures with 401', async () => {
    const event = subscriptionEvent('evt_bad_sig', 'subscription.activated', subscriptionData('00000000-0000-0000-0000-000000000001'));
    const rawBody = JSON.stringify(event);
    const now = Math.floor(Date.now() / 1000);
    const headers: (string | null)[] = [
      null,
      '',
      'garbage',
      `ts=${now}`,
      `h1=${'0'.repeat(64)}`,
      signWebhook(`${rawBody} `, TEST_PADDLE.PADDLE_WEBHOOK_SECRET), // body tampered after signing
      signWebhook(rawBody, 'a-different-secret'),
      signWebhook(rawBody, TEST_PADDLE.PADDLE_WEBHOOK_SECRET, now - 600), // stale
      signWebhook(rawBody, TEST_PADDLE.PADDLE_WEBHOOK_SECRET, now + 600), // far future
    ];
    for (const header of headers) {
      const res = await webhookRoute(webhookRequest(event, { rawBody, header }));
      expect(res.status).toBe(401);
      const body = await readJson<ErrorLike>(res);
      expect(body.error.code).toBe('INVALID_SIGNATURE');
    }
    expect(await query(`select 1 from webhook_events where id like '%evt_bad_sig%'`)).toHaveLength(0);
  });

  it('validates JSON and event ids after the signature is verified', async () => {
    const badJson = '{ not json';
    let res = await webhookRoute(webhookRequest(null, { rawBody: badJson }));
    expect(res.status).toBe(400);
    expect((await readJson<ErrorLike>(res)).error.code).toBe('INVALID_JSON');

    res = await webhookRoute(webhookRequest({ event_type: 'subscription.updated', data: {} }));
    expect(res.status).toBe(400);
    expect((await readJson<ErrorLike>(res)).error.code).toBe('INVALID_EVENT');

    res = await webhookRoute(webhookRequest({ event_id: '', notification_id: '', event_type: 'subscription.updated' }));
    expect(res.status).toBe(400);
    expect((await readJson<ErrorLike>(res)).error.code).toBe('INVALID_EVENT');
  });

  it('activates a Pro subscription from subscription.activated, records the event, and ignores duplicates', async () => {
    user = await createTestUser();
    const startsAt = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const endsAt = new Date(Date.now() + 29 * 24 * 3600 * 1000).toISOString();
    const event = subscriptionEvent(
      'evt_activated_1',
      'subscription.activated',
      subscriptionData(user.id, { periodStart: startsAt, periodEnd: endsAt }),
    );

    const res = await webhookRoute(webhookRequest(event));
    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({
      received: true,
      duplicate: false,
      processed: true,
      type: 'subscription.activated',
      detail: 'applied pro',
    });

    const sub = await queryOne<{
      plan: string;
      status: string;
      billing_provider: string;
      paddle_subscription_id: string;
      paddle_customer_id: string;
      price_id: string;
      current_period_start: Date;
      current_period_end: Date;
      cancel_at_period_end: boolean;
    }>(
      `select plan, status, billing_provider, paddle_subscription_id, paddle_customer_id, price_id,
              current_period_start, current_period_end, cancel_at_period_end
         from subscriptions where user_id = $1`,
      [user.id],
    );
    expect(sub).toMatchObject({
      plan: 'pro',
      status: 'active',
      billing_provider: 'paddle',
      paddle_subscription_id: 'sub_01integration',
      paddle_customer_id: 'ctm_01integration',
      price_id: TEST_PADDLE.PADDLE_PRICE_PRO,
      cancel_at_period_end: false,
    });
    expect(sub?.current_period_start.toISOString()).toBe(startsAt);
    expect(sub?.current_period_end.toISOString()).toBe(endsAt);

    const billingCustomer = await queryOne<{ paddle_customer_id: string }>(
      `select paddle_customer_id from billing_customers where user_id = $1`,
      [user.id],
    );
    expect(billingCustomer).toEqual({ paddle_customer_id: 'ctm_01integration' });

    const stored = await queryOne<{ id: string; provider: string; type: string; processed_at: Date | null; payload: { event_id: string } }>(
      `select id, provider, type, processed_at, payload from webhook_events where id = $1`,
      ['subscription.activated:evt_activated_1'],
    );
    expect(stored).toMatchObject({ id: 'subscription.activated:evt_activated_1', provider: 'paddle', type: 'subscription.activated' });
    expect(stored?.processed_at).toBeInstanceOf(Date);
    expect(stored?.payload.event_id).toBe('evt_activated_1');

    const quota = await getQuotaSnapshot(user.id);
    expect(quota).toMatchObject({ plan: 'pro', auditsLimit: 25, auditsRemaining: 25, periodSource: 'billing' });
    expect(quota.limits.exports).toBe(true);
    expect(quota.limits.shareLinks).toBe(true);
    expect(quota.billing).toMatchObject({
      plan: 'pro',
      status: 'active',
      paddle_subscription_id: 'sub_01integration',
      has_billing_account: true,
    });

    // Replaying the same event id is a no-op — even if the payload now claims cancellation.
    const replay = subscriptionEvent(
      'evt_activated_1',
      'subscription.activated',
      subscriptionData(user.id, { status: 'canceled', periodEnd: new Date(Date.now() - 1000).toISOString() }),
    );
    const dup = await webhookRoute(webhookRequest(replay));
    expect(dup.status).toBe(200);
    expect(await readJson(dup)).toEqual({ received: true, duplicate: true, processed: true, type: 'subscription.activated' });
    expect((await getQuotaSnapshot(user.id)).plan).toBe('pro');
    expect((await query(`select 1 from webhook_events where id = $1`, ['subscription.activated:evt_activated_1'])).length).toBe(1);
  });

  it('tracks scheduled cancellation and keeps paid access until the period ends on subscription.canceled', async () => {
    const member = await createTestUser();
    const futureEnd = new Date(Date.now() + 10 * 24 * 3600 * 1000).toISOString();

    // Activate Ultra on a separate customer id.
    const activated = await webhookRoute(
      webhookRequest(
        subscriptionEvent(
          'evt_u_activate',
          'subscription.activated',
          subscriptionData(member.id, { id: 'sub_ultra_1', customerId: 'ctm_ultra_1', priceId: TEST_PADDLE.PADDLE_PRICE_ULTRA, periodEnd: futureEnd }),
        ),
      ),
    );
    expect(await readJson(activated)).toMatchObject({ detail: 'applied ultra', duplicate: false });
    expect((await getQuotaSnapshot(member.id)).plan).toBe('ultra');

    // Customer schedules a cancellation at period end → flag flips, status stays active.
    const scheduled = await webhookRoute(
      webhookRequest(
        subscriptionEvent(
          'evt_u_schedule',
          'subscription.updated',
          subscriptionData(member.id, {
            id: 'sub_ultra_1',
            customerId: 'ctm_ultra_1',
            priceId: TEST_PADDLE.PADDLE_PRICE_ULTRA,
            periodEnd: futureEnd,
            scheduledAction: 'cancel',
          }),
        ),
      ),
    );
    expect(await readJson(scheduled)).toMatchObject({ duplicate: false, type: 'subscription.updated' });
    let row = await queryOne<{ status: string; cancel_at_period_end: boolean; plan: string }>(
      `select status, cancel_at_period_end, plan from subscriptions where user_id = $1`,
      [member.id],
    );
    expect(row).toEqual({ status: 'active', cancel_at_period_end: true, plan: 'ultra' });
    let quota = await getQuotaSnapshot(member.id);
    expect(quota.plan).toBe('ultra');
    expect(quota.billing.cancel_at_period_end).toBe(true);

    // Paddle confirms the cancellation with the period still in the future → access continues.
    const canceled = await webhookRoute(
      webhookRequest(
        subscriptionEvent(
          'evt_u_canceled',
          'subscription.canceled',
          subscriptionData(member.id, {
            id: 'sub_ultra_1',
            customerId: 'ctm_ultra_1',
            priceId: TEST_PADDLE.PADDLE_PRICE_ULTRA,
            status: 'canceled',
            periodEnd: futureEnd,
          }),
        ),
      ),
    );
    expect(await readJson(canceled)).toMatchObject({ duplicate: false, type: 'subscription.canceled', detail: 'applied ultra' });
    row = await queryOne(`select status, cancel_at_period_end, plan from subscriptions where user_id = $1`, [member.id]);
    expect(row).toEqual({ status: 'canceled', cancel_at_period_end: false, plan: 'ultra' });
    quota = await getQuotaSnapshot(member.id);
    expect(quota.plan).toBe('ultra');
    expect(quota.billing.status).toBe('canceled');
    expect(quota.periodSource).toBe('billing');

    // A later cancellation event whose period has already ended drops the user to Free.
    const ended = await webhookRoute(
      webhookRequest(
        subscriptionEvent(
          'evt_u_canceled_ended',
          'subscription.canceled',
          subscriptionData(member.id, {
            id: 'sub_ultra_1',
            customerId: 'ctm_ultra_1',
            priceId: TEST_PADDLE.PADDLE_PRICE_ULTRA,
            status: 'canceled',
            periodStart: new Date(Date.now() - 40 * 24 * 3600 * 1000).toISOString(),
            periodEnd: new Date(Date.now() - 24 * 3600 * 1000).toISOString(),
          }),
        ),
      ),
    );
    expect(ended.status).toBe(200);
    quota = await getQuotaSnapshot(member.id);
    expect(quota.plan).toBe('free');
    expect(quota.auditsLimit).toBe(3);
    expect(quota.periodSource).toBe('calendar');
  });

  it('resolves the user by Paddle customer id, keeps the existing plan on unknown prices, and handles missing links', async () => {
    const member = await createTestUser();
    await webhookRoute(
      webhookRequest(
        subscriptionEvent(
          'evt_resolve_activate',
          'subscription.activated',
          subscriptionData(member.id, { id: 'sub_resolve_1', customerId: 'ctm_resolve_1', priceId: TEST_PADDLE.PADDLE_PRICE_PRO }),
        ),
      ),
    );

    // No custom_data and an unrecognised price → falls back to the customer mapping and existing plan.
    const moved = await webhookRoute(
      webhookRequest(
        subscriptionEvent(
          'evt_resolve_update',
          'subscription.updated',
          subscriptionData(member.id, {
            id: 'sub_resolve_1',
            customerId: 'ctm_resolve_1',
            priceId: 'pri_unknown_future_price',
            status: 'past_due',
            omitCustomData: true,
          }),
        ),
      ),
    );
    expect(await readJson(moved)).toEqual({
      received: true,
      duplicate: false,
      processed: true,
      type: 'subscription.updated',
      detail: 'applied pro',
    });
    const row = await queryOne<{ plan: string; status: string; price_id: string; paddle_customer_id: string }>(
      `select plan, status, price_id, paddle_customer_id from subscriptions where user_id = $1`,
      [member.id],
    );
    expect(row).toEqual({
      plan: 'pro',
      status: 'past_due',
      price_id: 'pri_unknown_future_price',
      paddle_customer_id: 'ctm_resolve_1',
    });
    // past_due still retains paid access while Paddle retries the payment.
    expect((await getQuotaSnapshot(member.id)).plan).toBe('pro');

    // A subscription that maps to no local user is acknowledged but not applied.
    const orphan = await webhookRoute(
      webhookRequest(
        subscriptionEvent(
          'evt_resolve_orphan',
          'subscription.activated',
          subscriptionData('00000000-0000-0000-0000-000000000000', { id: 'sub_orphan', customerId: 'ctm_orphan' }),
        ),
      ),
    );
    expect(orphan.status).toBe(200);
    expect(await readJson(orphan)).toEqual({
      received: true,
      duplicate: false,
      processed: true,
      type: 'subscription.activated',
      detail: 'no local user matches this subscription',
    });
    expect(await queryOne(`select 1 from subscriptions where paddle_subscription_id = 'sub_orphan'`)).toBeNull();

    // A subscription event with no data.id is acknowledged with a reason.
    const malformed = await webhookRoute(
      webhookRequest(subscriptionEvent('evt_resolve_malformed', 'subscription.updated', { status: 'active' })),
    );
    expect(await readJson(malformed)).toMatchObject({ processed: true, detail: 'missing subscription id' });

    // applySubscriptionEvent handles null data without throwing.
    expect(await applySubscriptionEvent(null as never)).toEqual({ applied: false, reason: 'missing subscription id' });
  });

  it('records transaction events for audit, ignores unrelated events, and falls back to notification_id', async () => {
    const member = await createTestUser();
    const tx = await webhookRoute(
      webhookRequest(
        subscriptionEvent('evt_tx_completed', 'transaction.completed', {
          id: 'txn_01',
          status: 'completed',
          customer_id: 'ctm_tx',
          custom_data: { user_id: member.id, plan: 'pro' },
        }),
      ),
    );
    expect(tx.status).toBe(200);
    expect(await readJson(tx)).toEqual({
      received: true,
      duplicate: false,
      processed: true,
      type: 'transaction.completed',
      detail: 'recorded',
    });
    // Transaction events do not grant entitlements — subscription events do.
    expect(await queryOne(`select 1 from subscriptions where user_id = $1`, [member.id])).toBeNull();

    const other = await webhookRoute(
      webhookRequest({ notification_id: 'ntf_01', event_type: 'customer.updated', data: { id: 'ctm_tx' } }),
    );
    expect(await readJson(other)).toEqual({
      received: true,
      duplicate: false,
      processed: true,
      type: 'customer.updated',
      detail: 'ignored',
    });
    const stored = await queryOne<{ id: string; processed_at: Date }>(
      `select id, processed_at from webhook_events where id = $1`,
      ['customer.updated:ntf_01'],
    );
    expect(stored?.id).toBe('customer.updated:ntf_01');
    expect(stored?.processed_at).toBeInstanceOf(Date);

    // Without an event_type, the event is recorded under `unknown`.
    const unknown = await webhookRoute(webhookRequest({ event_id: 'evt_unknown_type', data: {} }));
    expect(await readJson(unknown)).toMatchObject({ processed: true, type: 'unknown', detail: 'ignored' });
  });
});

describe('dev plan switcher route', () => {
  let user: TestUser;

  beforeAll(async () => {
    await resetDb();
    user = await createTestUser();
  });

  beforeEach(() => {
    process.env.ALLOW_DEV_BILLING = 'true';
  });

  afterEach(() => {
    restoreEnv();
    authAs(null);
  });

  afterAll(async () => {
    await closeDb();
  });

  const postPlan = (body: unknown, headers: Record<string, string> = {}) =>
    devPlanRoute(jsonRequest('/api/billing/dev-plan', 'POST', body, headers));

  it('requires a session, same-origin, and a valid plan body', async () => {
    authAs(null);
    const anon = await postPlan({ plan: 'pro' });
    expect(anon.status).toBe(401);
    expect((await readJson<ErrorLike>(anon)).error.code).toBe('UNAUTHENTICATED');

    authAs(user.token);
    const badOrigin = await postPlan({ plan: 'pro' }, { origin: 'https://evil.example' });
    expect(badOrigin.status).toBe(403);
    expect((await readJson<ErrorLike>(badOrigin)).error.code).toBe('BAD_ORIGIN');

    for (const body of [{ plan: 'enterprise' }, { plan: 'gold' }, {}, { plan: 42 }]) {
      const res = await postPlan(body);
      expect(res.status).toBe(400);
      expect((await readJson<ErrorLike>(res)).error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('is hidden (404) unless ALLOW_DEV_BILLING=true in a non-production environment', async () => {
    authAs(user.token);
    process.env.ALLOW_DEV_BILLING = 'false';
    let res = await postPlan({ plan: 'pro' });
    expect(res.status).toBe(404);
    expect((await readJson<ErrorLike>(res)).error.code).toBe('NOT_FOUND');

    delete process.env.ALLOW_DEV_BILLING;
    res = await postPlan({ plan: 'pro' });
    expect(res.status).toBe(404);

    // Even with ALLOW_DEV_BILLING=true, production builds hide the endpoint.
    process.env.ALLOW_DEV_BILLING = 'true';
    const previousNodeEnv = process.env.NODE_ENV;
    Object.assign(process.env, { NODE_ENV: 'production' });
    try {
      res = await postPlan({ plan: 'pro' });
      expect(res.status).toBe(404);
      expect((await readJson<ErrorLike>(res)).error.code).toBe('NOT_FOUND');
    } finally {
      Object.assign(process.env, { NODE_ENV: previousNodeEnv });
    }
  });

  it('switches Free → Pro → Ultra → Free and reflects the new entitlements immediately', async () => {
    authAs(user.token);
    expect((await getQuotaSnapshot(user.id)).plan).toBe('free');

    const pro = await postPlan({ plan: 'pro' });
    expect(pro.status).toBe(200);
    const proBody = await readJson<{ ok: boolean; plan: string; quota: Record<string, unknown> }>(pro);
    expect(proBody.ok).toBe(true);
    expect(proBody.plan).toBe('pro');
    expect(proBody.quota).toMatchObject({
      plan: 'pro',
      plan_name: 'Pro',
      audits_limit: 25,
      exports: true,
      share_links: true,
      debate_rounds: 2,
      max_evidence: 70,
      max_active_cases: 25,
    });

    let sub = await queryOne<{ plan: string; status: string; billing_provider: string; paddle_subscription_id: string | null }>(
      `select plan, status, billing_provider, paddle_subscription_id from subscriptions where user_id = $1`,
      [user.id],
    );
    expect(sub).toEqual({ plan: 'pro', status: 'active', billing_provider: 'dev', paddle_subscription_id: null });

    const ultra = await postPlan({ plan: 'ultra' });
    expect(ultra.status).toBe(200);
    const ultraBody = await readJson<{ plan: string; quota: Record<string, unknown> }>(ultra);
    expect(ultraBody.plan).toBe('ultra');
    expect(ultraBody.quota).toMatchObject({
      plan: 'ultra',
      plan_name: 'Ultra',
      audits_limit: 100,
      exports: true,
      share_links: true,
      debate_rounds: 3,
      max_evidence: 130,
      max_active_cases: 200,
    });
    expect((await getQuotaSnapshot(user.id)).plan).toBe('ultra');

    const free = await postPlan({ plan: 'free' });
    expect(free.status).toBe(200);
    const freeBody = await readJson<{ plan: string; quota: Record<string, unknown> }>(free);
    expect(freeBody.plan).toBe('free');
    expect(freeBody.quota).toMatchObject({
      plan: 'free',
      audits_limit: 3,
      exports: false,
      share_links: false,
      debate_rounds: 1,
      max_evidence: 30,
      max_active_cases: 2,
    });
    sub = await queryOne(
      `select plan, status, billing_provider, paddle_subscription_id from subscriptions where user_id = $1`,
      [user.id],
    );
    expect(sub).toEqual({ plan: 'free', status: 'active', billing_provider: 'dev', paddle_subscription_id: null });

    const events = await query<{ props: { plan: string } }>(
      `select props from product_events where user_id = $1 and name = 'dev_plan_switched' order by id`,
      [user.id],
    );
    expect(events.map((e) => e.props.plan)).toEqual(['pro', 'ultra', 'free']);
  });

  it('can switch a user whose subscription is linked to Paddle (clearing the Paddle linkage)', async () => {
    const member = await createTestUser();
    await setSubscription(member.id, 'pro', { provider: 'paddle' });
    await execute(`update subscriptions set paddle_subscription_id = $2, price_id = $3 where user_id = $1`, [
      member.id,
      'sub_linked_1',
      'pri_pro',
    ]);
    authAs(member.token);
    const res = await postPlan({ plan: 'free' });
    expect(res.status).toBe(200);
    const row = await queryOne<{ plan: string; billing_provider: string; paddle_subscription_id: string | null; price_id: string | null }>(
      `select plan, billing_provider, paddle_subscription_id, price_id from subscriptions where user_id = $1`,
      [member.id],
    );
    expect(row).toEqual({ plan: 'free', billing_provider: 'dev', paddle_subscription_id: null, price_id: null });
  });
});

describe('Paddle checkout and portal routes', () => {
  let user: TestUser;

  beforeAll(async () => {
    await resetDb();
    user = await createTestUser();
  });

  beforeEach(() => {
    setEnv(TEST_PADDLE);
  });

  afterEach(() => {
    restoreEnv();
    vi.unstubAllGlobals();
    authAs(null);
  });

  afterAll(async () => {
    await closeDb();
  });

  const checkout = (body: unknown, headers: Record<string, string> = {}) =>
    checkoutRoute(jsonRequest('/api/billing/checkout', 'POST', body, headers));

  function fetchReturning(status: number, payload: unknown) {
    return vi.fn(async () =>
      new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } }),
    );
  }

  it('checkout requires a session, same-origin, a paid plan, and Paddle configuration', async () => {
    authAs(null);
    let res = await checkout({ plan: 'pro' });
    expect(res.status).toBe(401);

    authAs(user.token);
    res = await checkout({ plan: 'pro' }, { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
    expect((await readJson<ErrorLike>(res)).error.code).toBe('BAD_ORIGIN');

    for (const body of [{ plan: 'free' }, { plan: 'enterprise' }, {}]) {
      res = await checkout(body);
      expect(res.status).toBe(400);
      expect((await readJson<ErrorLike>(res)).error.code).toBe('VALIDATION_ERROR');
    }

    setEnv({});
    res = await checkout({ plan: 'pro' });
    expect(res.status).toBe(503);
    const body = await readJson<ErrorLike>(res);
    expect(body.error.code).toBe('BILLING_NOT_CONFIGURED');
    expect(body.error.message).toContain('Paddle');

    // Only one price id configured is still not enough to sell both plans.
    setEnv({ PADDLE_API_KEY: TEST_PADDLE.PADDLE_API_KEY, PADDLE_PRICE_PRO: TEST_PADDLE.PADDLE_PRICE_PRO });
    res = await checkout({ plan: 'ultra' });
    expect(res.status).toBe(503);
  });

  it('creates a Paddle transaction for Pro and returns the hosted checkout URL', async () => {
    const fetchMock = fetchReturning(201, {
      data: { id: 'txn_checkout_1', status: 'ready', checkout: { url: 'https://sandbox-checkout.paddle.io/txn_checkout_1' } },
    });
    vi.stubGlobal('fetch', fetchMock);
    authAs(user.token);

    const res = await checkout({ plan: 'pro' });
    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({
      url: 'https://sandbox-checkout.paddle.io/txn_checkout_1',
      transaction_id: 'txn_checkout_1',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://sandbox-api.paddle.com/transactions');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TEST_PADDLE.PADDLE_API_KEY}`);
    const sent = JSON.parse(String(init.body));
    expect(sent).toEqual({
      items: [{ price_id: TEST_PADDLE.PADDLE_PRICE_PRO, quantity: 1 }],
      custom_data: { user_id: user.id, plan: 'pro' },
    });

    const events = await query<{ props: Record<string, unknown> }>(
      `select props from product_events where user_id = $1 and name = 'checkout_created'`,
      [user.id],
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.props).toMatchObject({ plan: 'pro', transaction_id: 'txn_checkout_1' });
  });

  it('reuses the stored Paddle customer and targets production URLs when PADDLE_ENV=production', async () => {
    const member = await createTestUser();
    await execute(`insert into billing_customers (user_id, paddle_customer_id) values ($1, 'ctm_existing_9')`, [member.id]);
    process.env.PADDLE_ENV = 'production';
    const fetchMock = fetchReturning(201, {
      data: { id: 'txn_prod_1', checkout: { url: 'https://pay.paddle.io/checkout/txn_prod_1' } },
    });
    vi.stubGlobal('fetch', fetchMock);
    authAs(member.token);

    const res = await checkout({ plan: 'ultra' });
    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({ url: 'https://pay.paddle.io/checkout/txn_prod_1', transaction_id: 'txn_prod_1' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.paddle.com/transactions');
    expect(JSON.parse(String(init.body))).toEqual({
      items: [{ price_id: TEST_PADDLE.PADDLE_PRICE_ULTRA, quantity: 1 }],
      customer_id: 'ctm_existing_9',
      custom_data: { user_id: member.id, plan: 'ultra' },
    });
  });

  it('blocks buying a plan the user is already actively on (409 ALREADY_ON_PLAN), but allows switching plans', async () => {
    const member = await createTestUser();
    await setSubscription(member.id, 'pro');
    const fetchMock = fetchReturning(201, {
      data: { id: 'txn_switch_1', checkout: { url: 'https://sandbox-checkout.paddle.io/txn_switch_1' } },
    });
    vi.stubGlobal('fetch', fetchMock);
    authAs(member.token);

    const samePlan = await checkout({ plan: 'pro' });
    expect(samePlan.status).toBe(409);
    const body = await readJson<ErrorLike>(samePlan);
    expect(body.error.code).toBe('ALREADY_ON_PLAN');
    expect(body.error.message).toContain('Pro');
    expect(fetchMock).not.toHaveBeenCalled();

    // Trialing counts as active too.
    await setSubscription(member.id, 'ultra', { status: 'trialing' });
    const trialing = await checkout({ plan: 'ultra' });
    expect(trialing.status).toBe(409);
    expect((await readJson<ErrorLike>(trialing)).error.message).toContain('Ultra');
    expect(fetchMock).not.toHaveBeenCalled();

    // Switching plans is allowed.
    const switchRes = await checkout({ plan: 'pro' });
    expect(switchRes.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps Paddle API failures to 502 BILLING_UPSTREAM and logs no checkout event', async () => {
    const member = await createTestUser();
    vi.stubGlobal(
      'fetch',
      fetchReturning(400, { error: { code: 'invalid_field', detail: 'price_id is not valid' } }),
    );
    authAs(member.token);
    const res = await checkout({ plan: 'pro' });
    expect(res.status).toBe(502);
    const body = await readJson<ErrorLike>(res);
    expect(body.error.code).toBe('BILLING_UPSTREAM');
    expect(body.error.message).not.toContain('price_id'); // upstream detail is not leaked
    expect(await query(`select 1 from product_events where user_id = $1 and name = 'checkout_created'`, [member.id])).toHaveLength(0);
  });

  it('portal requires a billing account and opens a Paddle customer portal session', async () => {
    const portal = (headers: Record<string, string> = {}) =>
      portalRoute(jsonRequest('/api/billing/portal', 'POST', {}, headers));

    authAs(null);
    expect((await portal()).status).toBe(401);

    const noAccount = await createTestUser();
    authAs(noAccount.token);
    const missing = await portal();
    expect(missing.status).toBe(409);
    expect((await readJson<ErrorLike>(missing)).error.code).toBe('NO_BILLING_ACCOUNT');

    const badOrigin = await portal({ origin: 'https://evil.example' });
    expect(badOrigin.status).toBe(403);

    setEnv({});
    const unconfigured = await portal();
    expect(unconfigured.status).toBe(503);
    expect((await readJson<ErrorLike>(unconfigured)).error.code).toBe('BILLING_NOT_CONFIGURED');

    setEnv(TEST_PADDLE);
    const member = await createTestUser();
    await execute(`insert into billing_customers (user_id, paddle_customer_id) values ($1, 'ctm_portal_1')`, [member.id]);
    const fetchMock = fetchReturning(201, {
      data: { urls: { general: { overview: 'https://customer-portal.paddle.com/cpl_1' } } },
    });
    vi.stubGlobal('fetch', fetchMock);
    authAs(member.token);

    const ok = await portal();
    expect(ok.status).toBe(200);
    expect(await readJson(ok)).toEqual({ url: 'https://customer-portal.paddle.com/cpl_1' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://sandbox-api.paddle.com/customers/ctm_portal_1/portal-sessions');
    expect(init.method).toBe('POST');
  });
});
