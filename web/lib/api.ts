"use client";

export class ApiError extends Error {
  code: string;
  requestId?: string;

  constructor(code: string, message: string, requestId?: string) {
    super(message);
    this.code = code;
    this.requestId = requestId;
  }
}

function idempotencyKey() {
  return crypto.randomUUID();
}

// The Python backend sleeps on its free host and needs one request to wake
// (cold starts outlast the proxy timeout). A 503 from our own proxy therefore
// usually means "try again in a few seconds", so retry once after a pause.
// Reads and idempotent writes are safe to repeat: POST retries reuse the same
// idempotency key generated below.
const COLD_START_RETRY_DELAY_MS = 10_000;

type ApiBody<T> = {
  data?: T;
  error?: { code?: string; message?: string; requestId?: string };
} | null;

export async function api<T>(path: string, init: RequestInit = {}, idempotent = false): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (init.body) headers.set("content-type", "application/json");
  if (idempotent) headers.set("idempotency-key", idempotencyKey());
  const url = `/api/v1/${path.replace(/^\//, "")}`;
  const attempt = async (): Promise<{ response: Response; body: ApiBody<T> }> => {
    const response = await fetch(url, { ...init, headers, cache: "no-store" });
    const body = (await response.json().catch(() => null)) as ApiBody<T>;
    return { response, body };
  };
  let { response, body } = await attempt();
  if (response.status === 503 && body?.error?.code === "SERVICE_UNAVAILABLE") {
    await new Promise((resolve) => setTimeout(resolve, COLD_START_RETRY_DELAY_MS));
    ({ response, body } = await attempt());
  }
  if (!response.ok || !body?.data) {
    throw new ApiError(body?.error?.code ?? "REQUEST_FAILED", body?.error?.message ?? "The request could not be completed.", body?.error?.requestId);
  }
  return body.data;
}
