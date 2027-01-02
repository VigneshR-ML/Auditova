// Paddle Billing (API v2) client. Server-only. Handles hosted checkout via
// server-created transactions, customer portal sessions and webhook signature
// verification. Works against sandbox or live Paddle depending on PADDLE_ENV.

import { createHmac } from 'node:crypto';
import { isPlanId } from '@/lib/plans';
import type { PlanId } from '@/lib/types';
import { safeEqual } from '@/lib/utils/crypto';

function env(name: string): string {
  return (process.env[name] || '').trim();
}

export class BillingNotConfiguredError extends Error {
  constructor(message = 'Billing is not configured on this deployment yet.') {
    super(message);
    this.name = 'BillingNotConfiguredError';
  }
}

export class PaddleApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'PaddleApiError';
  }
}

export interface PaddleConfig {
  apiKey: string;
  webhookSecret: string;
  environment: 'sandbox' | 'production';
  apiBase: string;
  pricePro: string;
  priceUltra: string;
  priceCredits3: string;
  priceCredits10: string;
}

export function getPaddleConfig(): PaddleConfig | null {
  const apiKey = env('PADDLE_API_KEY');
  if (!apiKey) return null;
  const environment = env('PADDLE_ENV') === 'production' ? 'production' : 'sandbox';
  return {
    apiKey,
    webhookSecret: env('PADDLE_WEBHOOK_SECRET'),
    environment,
    apiBase: environment === 'production' ? 'https://api.paddle.com' : 'https://sandbox-api.paddle.com',
    pricePro: env('PADDLE_PRICE_PRO'),
    priceUltra: env('PADDLE_PRICE_ULTRA'),
    priceCredits3: env('PADDLE_PRICE_CREDITS_3'),
    priceCredits10: env('PADDLE_PRICE_CREDITS_10'),
  };
}

export function priceIdForPlan(plan: PlanId): string | null {
  const cfg = getPaddleConfig();
  if (!cfg) return null;
  if (plan === 'pro') return cfg.pricePro || null;
  if (plan === 'ultra') return cfg.priceUltra || null;
  return null;
}

export function planForPriceId(priceId: string | null | undefined): PlanId | null {
  if (!priceId) return null;
  const cfg = getPaddleConfig();
  if (!cfg) return null;
  if (cfg.pricePro && priceId === cfg.pricePro) return 'pro';
  if (cfg.priceUltra && priceId === cfg.priceUltra) return 'ultra';
  return null;
}

export function billingConfigured(): boolean {
  const cfg = getPaddleConfig();
  if (!cfg) return false;
  return Boolean(cfg.pricePro && cfg.priceUltra);
}

export function creditsBillingConfigured(): boolean {
  const cfg = getPaddleConfig();
  return Boolean(cfg?.priceCredits3 && cfg?.priceCredits10);
}

export function creditPackForPriceId(priceId: string | null | undefined): 3 | 10 | null {
  const cfg = getPaddleConfig();
  if (!cfg || !priceId) return null;
  if (cfg.priceCredits3 && priceId === cfg.priceCredits3) return 3;
  if (cfg.priceCredits10 && priceId === cfg.priceCredits10) return 10;
  return null;
}

export async function paddleRequest<T = unknown>(
  method: 'GET' | 'POST' | 'PATCH',
  path: string,
  body?: unknown,
  opts: { idempotencyKey?: string } = {},
): Promise<T> {
  const cfg = getPaddleConfig();
  if (!cfg) throw new BillingNotConfiguredError();
  const res = await fetch(`${cfg.apiBase}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${cfg.apiKey}`,
      'content-type': 'application/json',
      accept: 'application/json',
      ...(opts.idempotencyKey ? { 'paddle-retry-key': opts.idempotencyKey } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON upstream error
  }
  if (!res.ok) {
    const detail = json?.error?.detail || json?.error?.code || text.slice(0, 200) || `HTTP ${res.status}`;
    throw new PaddleApiError(`Paddle API error (${res.status}): ${detail}`, res.status);
  }
  return (json?.data ?? json) as T;
}

interface TransactionResult {
  id: string;
  status?: string;
  checkout?: { url?: string };
}

/** Create a server-side transaction and return Paddle's hosted checkout URL. */
export async function createCheckoutTransaction(input: {
  userId: string;
  plan: PlanId;
  customerId?: string | null;
}): Promise<{ url: string; transactionId: string }> {
  const priceId = priceIdForPlan(input.plan);
  if (!priceId) throw new BillingNotConfiguredError('This plan is not configured for checkout yet.');
  const data = await paddleRequest<TransactionResult>('POST', '/transactions', {
    items: [{ price_id: priceId, quantity: 1 }],
    ...(input.customerId ? { customer_id: input.customerId } : {}),
    custom_data: { user_id: input.userId, plan: input.plan },
  });
  const url = data.checkout?.url;
  if (!url) throw new PaddleApiError('Paddle did not return a checkout URL', 502);
  return { url, transactionId: data.id };
}

export async function createCreditCheckoutTransaction(input: {
  userId: string;
  credits: 3 | 10;
  customerId?: string | null;
}): Promise<{ url: string; transactionId: string }> {
  const cfg = getPaddleConfig();
  if (!cfg) throw new BillingNotConfiguredError();
  const priceId = input.credits === 3 ? cfg.priceCredits3 : cfg.priceCredits10;
  if (!priceId) throw new BillingNotConfiguredError('Credit packs are not configured on this deployment yet.');
  const data = await paddleRequest<TransactionResult>('POST', '/transactions', {
    items: [{ price_id: priceId, quantity: 1 }],
    ...(input.customerId ? { customer_id: input.customerId } : {}),
    custom_data: { user_id: input.userId, credit_pack: String(input.credits) },
  });
  const url = data.checkout?.url;
  if (!url) throw new PaddleApiError('Paddle did not return a checkout URL', 502);
  return { url, transactionId: data.id };
}

interface PortalResult {
  urls?: { general?: { overview?: string } };
}

export async function createPortalSession(customerId: string): Promise<{ url: string }> {
  const data = await paddleRequest<PortalResult>('POST', `/customers/${encodeURIComponent(customerId)}/portal-sessions`, {});
  const url = data.urls?.general?.overview;
  if (!url) throw new PaddleApiError('Paddle did not return a portal URL', 502);
  return { url };
}

/**
 * Verify a `Paddle-Signature` header of the form `ts=169...;h1=hex...`.
 * Signed payload is `${ts}:${rawBody}` with HMAC-SHA256 using the notification
 * secret. Rejects stale timestamps (>5 minutes) to prevent replay.
 */
export function verifyPaddleSignature(
  rawBody: string,
  header: string | null | undefined,
  secret: string,
  nowMs: number = Date.now(),
): boolean {
  if (!header || !secret) return false;
  let ts: string | null = null;
  const signatures: string[] = [];
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key === 'ts') ts = value;
    else if (key === 'h1' && value) signatures.push(value);
  }
  if (!ts || signatures.length === 0) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return false;
  if (Math.abs(nowMs / 1000 - tsNum) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${ts}:${rawBody}`).digest('hex');
  return signatures.some((sig) => safeEqual(sig.toLowerCase(), expected));
}

export type PaddleSubscriptionStatus = 'active' | 'trialing' | 'past_due' | 'paused' | 'canceled';

export interface PaddleSubscriptionData {
  id: string;
  status: string;
  customer_id?: string;
  customerId?: string;
  custom_data?: Record<string, unknown> | null;
  current_billing_period?: { starts_at?: string; ends_at?: string } | null;
  items?: { price?: { id?: string }; quantity?: number }[];
  scheduled_change?: { action?: string; effective_at?: string } | null;
}

export function normalizeSubscription(data: PaddleSubscriptionData): {
  paddleSubscriptionId: string;
  customerId: string | null;
  status: PaddleSubscriptionStatus;
  priceId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  userId: string | null;
  planHint: PlanId | null;
} {
  const rawStatus = (data.status || '').toLowerCase();
  const status: PaddleSubscriptionStatus = ['active', 'trialing', 'past_due', 'paused', 'canceled'].includes(rawStatus)
    ? (rawStatus as PaddleSubscriptionStatus)
    : 'active';
  const userIdRaw = typeof data.custom_data?.user_id === 'string' ? data.custom_data.user_id : null;
  const userId = userIdRaw && /^[0-9a-f-]{36}$/i.test(userIdRaw) ? userIdRaw : null;
  const planHint = isPlanId(data.custom_data?.plan) ? (data.custom_data!.plan as PlanId) : null;
  const periodStart = data.current_billing_period?.starts_at ?? null;
  const periodEnd = data.current_billing_period?.ends_at ?? null;
  const cancelAtPeriodEnd = data.scheduled_change?.action === 'cancel';
  return {
    paddleSubscriptionId: data.id,
    customerId: data.customer_id ?? data.customerId ?? null,
    status,
    priceId: data.items?.[0]?.price?.id ?? null,
    periodStart,
    periodEnd,
    cancelAtPeriodEnd,
    userId,
    planHint,
  };
}
