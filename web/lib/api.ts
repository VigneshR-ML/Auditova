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

export async function api<T>(path: string, init: RequestInit = {}, idempotent = false): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (init.body) headers.set("content-type", "application/json");
  if (idempotent) headers.set("idempotency-key", idempotencyKey());
  const response = await fetch(`/api/v1/${path.replace(/^\//, "")}`, { ...init, headers, cache: "no-store" });
  const body = await response.json().catch(() => null) as { data?: T; error?: { code?: string; message?: string; requestId?: string } } | null;
  if (!response.ok || !body?.data) {
    throw new ApiError(body?.error?.code ?? "REQUEST_FAILED", body?.error?.message ?? "The request could not be completed.", body?.error?.requestId);
  }
  return body.data;
}
