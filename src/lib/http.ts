// HTTP helpers shared by route handlers: JSON responses, uniform error shape,
// body validation, client IP extraction and same-origin enforcement.

import { NextResponse } from 'next/server';
import { ZodError, type ZodType } from 'zod';
import { appUrl, isProduction } from '@/lib/env';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

const NO_STORE = { 'cache-control': 'no-store' };

export function json<T>(data: T, status = 200, headers?: HeadersInit): NextResponse {
  return NextResponse.json(data, { status, headers: { ...NO_STORE, ...(headers ?? {}) } });
}

export function errorJson(status: number, code: string, message: string, details?: unknown): NextResponse<ErrorBody> {
  const body: ErrorBody = { error: { code, message, ...(details === undefined ? {} : { details }) } };
  return NextResponse.json(body, { status, headers: NO_STORE });
}

interface StructuralError {
  name?: string;
  code?: unknown;
  status?: unknown;
  details?: unknown;
  retryAfter?: unknown;
  message?: string;
}

/** Map any thrown error to a safe JSON error response. Never leaks stack traces. */
export function handleRouteError(err: unknown): NextResponse<ErrorBody> {
  if (err instanceof ApiError) return errorJson(err.status, err.code, err.message, err.details);
  if (err instanceof ZodError) {
    return errorJson(
      400,
      'VALIDATION_ERROR',
      'Some fields are invalid.',
      err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    );
  }
  if (err instanceof Error) {
    const e = err as Error & StructuralError;
    if (e.name === 'RunError') {
      const code = String(e.code ?? 'INVALID');
      const status =
        code === 'NOT_FOUND' ? 404 : code === 'CASE_BUSY' ? 409 : code === 'QUOTA_EXCEEDED' ? 402 : code === 'CASE_LIMIT' ? 403 : 400;
      return errorJson(status, code, e.message || 'Request could not be completed.', e.details);
    }
    if (e.name === 'RateLimitError') {
      const retry = Math.max(1, Number(e.retryAfter) || 60);
      const res = errorJson(429, 'RATE_LIMITED', e.message || 'Too many requests. Try again shortly.', { retry_after: retry });
      res.headers.set('retry-after', String(retry));
      return res;
    }
    if (e.name === 'GrillError') {
      const status = Number(e.status) || 400;
      return errorJson(status, String(e.code ?? 'GRILL_ERROR'), e.message || 'The grilling request could not be completed.');
    }
    if (e.name === 'BillingNotConfiguredError') return errorJson(503, 'BILLING_NOT_CONFIGURED', e.message);
    if (e.name === 'PaddleApiError') return errorJson(502, 'BILLING_UPSTREAM', 'The billing provider rejected the request. Try again shortly.');
  }
  console.error('[api] unhandled error:', err);
  return errorJson(500, 'INTERNAL_ERROR', 'Something went wrong on our side. The incident has been logged.');
}

/** Parse and validate a JSON request body. */
export async function parseJsonBody<T>(req: Request, schema: ZodType<T>): Promise<T> {
  const contentType = req.headers.get('content-type') ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    throw new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Send the request body as application/json.');
  }
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    throw new ApiError(400, 'INVALID_JSON', 'Request body is not valid JSON.');
  }
  return schema.parse(raw);
}

export function clientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const real = req.headers.get('x-real-ip');
  if (real) return real.trim().slice(0, 64);
  return '127.0.0.1';
}

function allowedOrigins(req: Request): Set<string> {
  const out = new Set<string>();
  try {
    out.add(new URL(appUrl()).origin);
  } catch {
    // ignore malformed APP_URL
  }
  try {
    out.add(new URL(req.url).origin);
  } catch {
    // ignore
  }
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
  const proto = req.headers.get('x-forwarded-proto') || (isProduction() ? 'https' : 'http');
  if (host) out.add(`${proto}://${host}`);
  return out;
}

/**
 * CSRF defence for cookie-authenticated mutating requests. When a browser sends
 * an Origin header it must match this deployment; server-to-server calls (no
 * Origin) are allowed through. Also rejects `Sec-Fetch-Site: cross-site`.
 */
export function assertSameOrigin(req: Request): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return;
  if (req.headers.get('sec-fetch-site') === 'cross-site') {
    throw new ApiError(403, 'BAD_ORIGIN', 'Cross-site request blocked.');
  }
  const origin = req.headers.get('origin');
  if (!origin) return;
  let normalized: string;
  try {
    normalized = new URL(origin).origin;
  } catch {
    throw new ApiError(403, 'BAD_ORIGIN', 'Invalid request origin.');
  }
  if (!allowedOrigins(req).has(normalized)) {
    throw new ApiError(403, 'BAD_ORIGIN', 'Request origin is not allowed.');
  }
}

/** Extract a bearer token (cron / API use) from the Authorization header. */
export function bearerToken(req: Request): string | null {
  const h = req.headers.get('authorization') ?? '';
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1]!.trim() : null;
}

/** Build an absolute app URL from a path. */
export function absoluteUrl(path: string): string {
  return `${appUrl()}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Response helpers for redirects (used by OAuth routes). */
export function redirectTo(location: string, status = 303): NextResponse {
  return new NextResponse(null, { status, headers: { location, 'cache-control': 'no-store' } });
}
