// Fixed-window rate limiter persisted in Postgres so limits hold across
// serverless instances. A single atomic upsert per hit.

import { queryOne } from '@/lib/db';

export class RateLimitError extends Error {
  readonly name = 'RateLimitError';
  constructor(
    message: string,
    public readonly retryAfter: number,
    public readonly status = 429,
    public readonly code = 'RATE_LIMITED',
  ) {
    super(message);
  }
}

export interface RateLimitResult {
  allowed: boolean;
  count: number;
  limit: number;
  remaining: number;
  retryAfterSec: number;
}

export async function rateLimit(key: string, limit: number, windowSec: number): Promise<RateLimitResult> {
  const window = Math.max(1, Math.trunc(windowSec));
  const max = Math.max(1, Math.trunc(limit));
  // Every placeholder used in the SQL must appear in it — Postgres cannot infer
  // the type of a parameter that is never referenced (e.g. an unused `$2`).
  const row = await queryOne<{ count: number; window_start: Date; now: Date }>(
    `insert into rate_limits (key, window_start, count)
     values ($1, now(), 1)
     on conflict (key) do update set
       count = case when rate_limits.window_start <= now() - ($2 || ' seconds')::interval then 1 else rate_limits.count + 1 end,
       window_start = case when rate_limits.window_start <= now() - ($2 || ' seconds')::interval then now() else rate_limits.window_start end
     returning count, window_start, now() as now`,
    [key.slice(0, 200), String(window)],
  );
  const count = Number(row?.count ?? 1);
  const nowMs = row?.now ? new Date(row.now).getTime() : Date.now();
  const startMs = row?.window_start ? new Date(row.window_start).getTime() : nowMs;
  const retryAfterSec = Math.max(1, Math.ceil((startMs + window * 1000 - nowMs) / 1000));
  return {
    allowed: count <= max,
    count,
    limit: max,
    remaining: Math.max(0, max - count),
    retryAfterSec,
  };
}

/** Throws RateLimitError when the limit is exceeded. */
export async function enforceRateLimit(key: string, limit: number, windowSec: number, message?: string): Promise<void> {
  const result = await rateLimit(key, limit, windowSec);
  if (!result.allowed) {
    const mins = Math.ceil(result.retryAfterSec / 60);
    throw new RateLimitError(message ?? `Too many attempts. Try again in about ${mins} minute${mins === 1 ? '' : 's'}.`, result.retryAfterSec);
  }
}
