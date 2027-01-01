// Tiny typed fetch wrapper for client components. Normalises the API's
// uniform error envelope into ApiClientError.

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export async function apiFetch<T>(
  path: string,
  options: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: options.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiClientError(0, 'NETWORK_ERROR', 'Could not reach the server. Check your connection and try again.');
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const body = data as { error?: { code?: string; message?: string; details?: unknown } } | null;
    throw new ApiClientError(
      res.status,
      body?.error?.code ?? 'REQUEST_FAILED',
      body?.error?.message ?? `The request failed (HTTP ${res.status}). Try again.`,
      body?.error?.details,
    );
  }
  return data as T;
}

/** Extract `{ field: message }` pairs from a server VALIDATION_ERROR, if present. */
export function fieldErrorsFrom(error: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (error instanceof ApiClientError && Array.isArray(error.details)) {
    for (const item of error.details as { path?: string; message?: string }[]) {
      if (item && typeof item.path === 'string' && typeof item.message === 'string' && !out[item.path]) {
        out[item.path] = item.message;
      }
    }
  }
  return out;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiClientError) return error.message;
  if (error instanceof Error) return error.message;
  return 'Something went wrong. Try again.';
}
