import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHmac } from 'node:crypto';
import {
  BillingNotConfiguredError,
  PaddleApiError,
  getPaddleConfig,
  billingConfigured,
  priceIdForPlan,
  planForPriceId,
  paddleRequest,
  createCheckoutTransaction,
  createPortalSession,
  verifyPaddleSignature,
  normalizeSubscription,
} from '@/lib/billing/paddle';

const PADDLE_KEYS = [
  'PADDLE_API_KEY',
  'PADDLE_WEBHOOK_SECRET',
  'PADDLE_ENV',
  'PADDLE_PRICE_PRO',
  'PADDLE_PRICE_ULTRA',
] as const;

const ORIGINAL_ENV: Record<string, string | undefined> = Object.fromEntries(
  PADDLE_KEYS.map((k) => [k, process.env[k]]),
);

function setEnv(values: Partial<Record<(typeof PADDLE_KEYS)[number], string>>): void {
  for (const k of PADDLE_KEYS) {
    const v = values[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

beforeEach(() => setEnv({}));
afterEach(() => {
  setEnv({});
  for (const k of PADDLE_KEYS) {
    const v = ORIGINAL_ENV[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.unstubAllGlobals();
});

function sign(body: string, ts: number | string, secret: string): string {
  return createHmac('sha256', secret).update(`${ts}:${body}`).digest('hex');
}

describe('verifyPaddleSignature', () => {
  const secret = 'pdl_ntfset_test_secret';
  const body = JSON.stringify({ event_id: 'evt_01', event_type: 'subscription.activated' });
  const now = 1_767_225_600_000; // 2026-01-01T12:00:00Z
  const ts = Math.floor(now / 1000);

  it('accepts a correctly signed, fresh payload', () => {
    const header = `ts=${ts};h1=${sign(body, ts, secret)}`;
    expect(verifyPaddleSignature(body, header, secret, now)).toBe(true);
  });

  it('accepts signatures within the 5 minute tolerance', () => {
    const header = `ts=${ts - 300};h1=${sign(body, ts - 300, secret)}`;
    expect(verifyPaddleSignature(body, header, secret, now)).toBe(true);
    const headerFuture = `ts=${ts + 299};h1=${sign(body, ts + 299, secret)}`;
    expect(verifyPaddleSignature(body, headerFuture, secret, now)).toBe(true);
  });

  it('rejects stale or far-future timestamps (replay protection)', () => {
    const old = ts - 301;
    expect(verifyPaddleSignature(body, `ts=${old};h1=${sign(body, old, secret)}`, secret, now)).toBe(false);
    const future = ts + 301;
    expect(verifyPaddleSignature(body, `ts=${future};h1=${sign(body, future, secret)}`, secret, now)).toBe(false);
  });

  it('rejects a tampered body under the original signature', () => {
    const header = `ts=${ts};h1=${sign(body, ts, secret)}`;
    expect(verifyPaddleSignature(`${body} `, header, secret, now)).toBe(false);
    expect(verifyPaddleSignature('{"event_type":"subscription.canceled"}', header, secret, now)).toBe(false);
  });

  it('rejects missing headers, missing parts, empty secrets, and malformed timestamps', () => {
    const valid = sign(body, ts, secret);
    expect(verifyPaddleSignature(body, null, secret, now)).toBe(false);
    expect(verifyPaddleSignature(body, undefined, secret, now)).toBe(false);
    expect(verifyPaddleSignature(body, '', secret, now)).toBe(false);
    expect(verifyPaddleSignature(body, `ts=${ts}`, secret, now)).toBe(false);
    expect(verifyPaddleSignature(body, `h1=${valid}`, secret, now)).toBe(false);
    expect(verifyPaddleSignature(body, `ts=${ts};h1=${valid}`, '', now)).toBe(false);
    expect(verifyPaddleSignature(body, `ts=not-a-number;h1=${valid}`, secret, now)).toBe(false);
    expect(verifyPaddleSignature(body, `ts=${ts};h1=`, secret, now)).toBe(false);
    expect(verifyPaddleSignature(body, `garbage;ts=${ts};h1=${valid}`, secret, now)).toBe(true);
  });

  it('rejects a wrong secret', () => {
    const header = `ts=${ts};h1=${sign(body, ts, 'other-secret')}`;
    expect(verifyPaddleSignature(body, header, secret, now)).toBe(false);
  });

  it('accepts any matching h1 when multiple signatures are present', () => {
    const good = sign(body, ts, secret);
    const header = `ts=${ts};h1=${'0'.repeat(64)};h1=${good}`;
    expect(verifyPaddleSignature(body, header, secret, now)).toBe(true);
    expect(verifyPaddleSignature(body, `ts=${ts};h1=${'0'.repeat(64)}`, secret, now)).toBe(false);
  });

  it('compares signatures case-insensitively (uppercase hex h1)', () => {
    const header = `ts=${ts};h1=${sign(body, ts, secret).toUpperCase()}`;
    expect(verifyPaddleSignature(body, header, secret, now)).toBe(true);
  });

  it('tolerates whitespace around header parts', () => {
    const header = ` ts=${ts} ; h1=${sign(body, ts, secret)} `;
    expect(verifyPaddleSignature(body, header, secret, now)).toBe(true);
  });
});

describe('Paddle configuration', () => {
  it('is unconfigured without an API key', () => {
    expect(getPaddleConfig()).toBeNull();
    expect(billingConfigured()).toBe(false);
    expect(priceIdForPlan('pro')).toBeNull();
    expect(planForPriceId('pri_123')).toBeNull();
  });

  it('treats a whitespace-only API key as unset', () => {
    setEnv({ PADDLE_API_KEY: '   ' });
    expect(getPaddleConfig()).toBeNull();
  });

  it('defaults to sandbox and derives the API base from PADDLE_ENV', () => {
    setEnv({
      PADDLE_API_KEY: ' pdl_sdbx_apikey_123 ',
      PADDLE_WEBHOOK_SECRET: 'whsec',
      PADDLE_PRICE_PRO: 'pri_pro',
      PADDLE_PRICE_ULTRA: 'pri_ultra',
    });
    const sandbox = getPaddleConfig()!;
    expect(sandbox).toEqual({
      apiKey: 'pdl_sdbx_apikey_123',
      webhookSecret: 'whsec',
      environment: 'sandbox',
      apiBase: 'https://sandbox-api.paddle.com',
      pricePro: 'pri_pro',
      priceUltra: 'pri_ultra',
    });

    process.env.PADDLE_ENV = 'production';
    expect(getPaddleConfig()!.environment).toBe('production');
    expect(getPaddleConfig()!.apiBase).toBe('https://api.paddle.com');

    process.env.PADDLE_ENV = 'staging';
    expect(getPaddleConfig()!.environment).toBe('sandbox');
    expect(getPaddleConfig()!.apiBase).toBe('https://sandbox-api.paddle.com');
  });

  it('requires the API key and both price IDs to consider billing configured', () => {
    setEnv({ PADDLE_API_KEY: 'key' });
    expect(billingConfigured()).toBe(false);
    setEnv({ PADDLE_API_KEY: 'key', PADDLE_PRICE_PRO: 'pri_pro' });
    expect(billingConfigured()).toBe(false);
    setEnv({ PADDLE_API_KEY: 'key', PADDLE_PRICE_ULTRA: 'pri_ultra' });
    expect(billingConfigured()).toBe(false);
    setEnv({ PADDLE_API_KEY: 'key', PADDLE_PRICE_PRO: 'pri_pro', PADDLE_PRICE_ULTRA: 'pri_ultra' });
    expect(billingConfigured()).toBe(true);
    // Webhook secret is not required to start checkout, only to verify webhooks.
    expect(getPaddleConfig()!.webhookSecret).toBe('');
  });

  it('maps plans to price IDs and back', () => {
    setEnv({ PADDLE_API_KEY: 'key', PADDLE_PRICE_PRO: 'pri_pro', PADDLE_PRICE_ULTRA: 'pri_ultra' });
    expect(priceIdForPlan('pro')).toBe('pri_pro');
    expect(priceIdForPlan('ultra')).toBe('pri_ultra');
    expect(priceIdForPlan('free')).toBeNull();
    expect(planForPriceId('pri_pro')).toBe('pro');
    expect(planForPriceId('pri_ultra')).toBe('ultra');
    expect(planForPriceId('pri_other')).toBeNull();
    expect(planForPriceId(null)).toBeNull();
    expect(planForPriceId(undefined)).toBeNull();
    expect(planForPriceId('')).toBeNull();
  });
});

describe('normalizeSubscription', () => {
  const USER_ID = '3f2a1b4c-5d6e-7f80-9a1b-2c3d4e5f6a7b';
  const base = {
    id: 'sub_01hxyz',
    status: 'active',
    customer_id: 'ctm_123',
    custom_data: { user_id: USER_ID, plan: 'pro' },
    current_billing_period: { starts_at: '2026-01-01T00:00:00Z', ends_at: '2026-02-01T00:00:00Z' },
    items: [{ price: { id: 'pri_pro' }, quantity: 1 }],
  };

  it('maps a full active subscription', () => {
    expect(normalizeSubscription(base)).toEqual({
      paddleSubscriptionId: 'sub_01hxyz',
      customerId: 'ctm_123',
      status: 'active',
      priceId: 'pri_pro',
      periodStart: '2026-01-01T00:00:00Z',
      periodEnd: '2026-02-01T00:00:00Z',
      cancelAtPeriodEnd: false,
      userId: USER_ID,
      planHint: 'pro',
    });
  });

  it('flags cancelAtPeriodEnd only when a cancel is scheduled', () => {
    expect(
      normalizeSubscription({ ...base, scheduled_change: { action: 'cancel', effective_at: '2026-02-01T00:00:00Z' } })
        .cancelAtPeriodEnd,
    ).toBe(true);
    expect(normalizeSubscription({ ...base, scheduled_change: { action: 'pause' } }).cancelAtPeriodEnd).toBe(false);
    expect(normalizeSubscription({ ...base, scheduled_change: null }).cancelAtPeriodEnd).toBe(false);
    expect(normalizeSubscription({ ...base, scheduled_change: { action: 'resume' } }).cancelAtPeriodEnd).toBe(false);
  });

  it('accepts every supported status and normalises case and unknown values', () => {
    for (const s of ['active', 'trialing', 'past_due', 'paused', 'canceled']) {
      expect(normalizeSubscription({ ...base, status: s }).status).toBe(s);
    }
    expect(normalizeSubscription({ ...base, status: 'PAST_DUE' }).status).toBe('past_due');
    expect(normalizeSubscription({ ...base, status: 'something_new' }).status).toBe('active');
    expect(normalizeSubscription({ ...base, status: '' }).status).toBe('active');
    expect(normalizeSubscription({ ...base, status: undefined as unknown as string }).status).toBe('active');
  });

  it('falls back to camelCase customerId and handles missing optional fields', () => {
    const out = normalizeSubscription({
      id: 'sub_min',
      status: 'trialing',
      customerId: 'ctm_camel',
      custom_data: null,
      current_billing_period: null,
      items: [],
    });
    expect(out.customerId).toBe('ctm_camel');
    expect(out.periodStart).toBeNull();
    expect(out.periodEnd).toBeNull();
    expect(out.priceId).toBeNull();
    expect(out.userId).toBeNull();
    expect(out.planHint).toBeNull();
    expect(out.cancelAtPeriodEnd).toBe(false);
    expect(out.status).toBe('trialing');
  });

  it('prefers customer_id over customerId', () => {
    expect(normalizeSubscription({ ...base, customerId: 'ctm_camel' }).customerId).toBe('ctm_123');
  });

  it('only accepts UUID user ids and known plans from custom_data', () => {
    expect(normalizeSubscription({ ...base, custom_data: { user_id: 'not-a-uuid', plan: 'pro' } }).userId).toBeNull();
    expect(normalizeSubscription({ ...base, custom_data: { user_id: '123', plan: 'pro' } }).userId).toBeNull();
    expect(normalizeSubscription({ ...base, custom_data: { user_id: 42, plan: 'pro' } }).userId).toBeNull();
    expect(normalizeSubscription({ ...base, custom_data: { user_id: USER_ID, plan: 'enterprise' } }).planHint).toBeNull();
    expect(normalizeSubscription({ ...base, custom_data: { user_id: USER_ID, plan: 'ultra' } }).planHint).toBe('ultra');
    expect(normalizeSubscription({ ...base, custom_data: { user_id: USER_ID.toUpperCase(), plan: 'free' } })).toMatchObject({
      userId: USER_ID.toUpperCase(),
      planHint: 'free',
    });
  });
});

describe('Paddle API client (mocked fetch)', () => {
  const configured = {
    PADDLE_API_KEY: 'pdl_sdbx_apikey_test',
    PADDLE_PRICE_PRO: 'pri_pro',
    PADDLE_PRICE_ULTRA: 'pri_ultra',
  } as const;

  it('throws BillingNotConfiguredError without API credentials', async () => {
    await expect(paddleRequest('GET', '/transactions')).rejects.toBeInstanceOf(BillingNotConfiguredError);
    await expect(createCheckoutTransaction({ userId: 'u', plan: 'pro' })).rejects.toBeInstanceOf(
      BillingNotConfiguredError,
    );
  });

  it('refuses checkout for the free plan or when the price id is missing', async () => {
    setEnv(configured);
    await expect(createCheckoutTransaction({ userId: 'u', plan: 'free' })).rejects.toBeInstanceOf(
      BillingNotConfiguredError,
    );
    setEnv({ PADDLE_API_KEY: 'key', PADDLE_PRICE_PRO: 'pri_pro' });
    await expect(createCheckoutTransaction({ userId: 'u', plan: 'ultra' })).rejects.toBeInstanceOf(
      BillingNotConfiguredError,
    );
  });

  it('creates a checkout transaction and returns the hosted checkout URL', async () => {
    setEnv({ ...configured, PADDLE_ENV: 'production' });
    const fetchMock = vi.fn(async () => {
      return new Response(
        JSON.stringify({ data: { id: 'txn_123', status: 'ready', checkout: { url: 'https://pay.paddle.io/checkout/txn_123' } } }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await createCheckoutTransaction({ userId: 'user-1', plan: 'ultra', customerId: 'ctm_9' });
    expect(result).toEqual({ url: 'https://pay.paddle.io/checkout/txn_123', transactionId: 'txn_123' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.paddle.com/transactions');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer pdl_sdbx_apikey_test');
    expect(headers['content-type']).toBe('application/json');
    const sent = JSON.parse(String(init.body));
    expect(sent).toEqual({
      items: [{ price_id: 'pri_ultra', quantity: 1 }],
      customer_id: 'ctm_9',
      custom_data: { user_id: 'user-1', plan: 'ultra' },
    });
  });

  it('omits customer_id when no Paddle customer exists yet', async () => {
    setEnv(configured);
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: { id: 'txn_1', checkout: { url: 'https://sandbox-checkout.paddle.io/txn_1' } } }), {
        status: 201,
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    await createCheckoutTransaction({ userId: 'user-2', plan: 'pro' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://sandbox-api.paddle.com/transactions');
    expect(JSON.parse(String(init.body))).not.toHaveProperty('customer_id');
    expect(JSON.parse(String(init.body)).custom_data).toEqual({ user_id: 'user-2', plan: 'pro' });
  });

  it('surfaces Paddle API errors with status and detail', async () => {
    setEnv(configured);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: { code: 'invalid_field', detail: 'price_id is not valid' } }), { status: 400 })),
    );
    const err = await createCheckoutTransaction({ userId: 'u', plan: 'pro' }).catch((e) => e);
    expect(err).toBeInstanceOf(PaddleApiError);
    expect((err as PaddleApiError).status).toBe(400);
    expect((err as Error).message).toContain('price_id is not valid');
  });

  it('throws when Paddle does not return a checkout URL', async () => {
    setEnv(configured);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: { id: 'txn_2' } }), { status: 201 })));
    const err = await createCheckoutTransaction({ userId: 'u', plan: 'pro' }).catch((e) => e);
    expect(err).toBeInstanceOf(PaddleApiError);
    expect((err as PaddleApiError).status).toBe(502);
  });

  it('creates a customer portal session', async () => {
    setEnv(configured);
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ data: { urls: { general: { overview: 'https://customer-portal.paddle.com/cpl_123' } } } }),
        { status: 201 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);
    await expect(createPortalSession('ctm_123')).resolves.toEqual({ url: 'https://customer-portal.paddle.com/cpl_123' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://sandbox-api.paddle.com/customers/ctm_123/portal-sessions');
    expect(init.method).toBe('POST');
  });

  it('fails cleanly when the portal session has no URL', async () => {
    setEnv(configured);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ data: {} }), { status: 201 })));
    await expect(createPortalSession('ctm_123')).rejects.toBeInstanceOf(PaddleApiError);
  });
});
