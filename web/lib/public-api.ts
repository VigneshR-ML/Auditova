"use client";

import { ApiError } from "./api";

function createIdempotencyKey() {
  return crypto.randomUUID();
}

export async function publicApi<T>(
  path: string,
  init: RequestInit = {},
  idempotent: boolean | string = false,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("accept", "application/json");
  if (init.body) headers.set("content-type", "application/json");
  if (idempotent) {
    headers.set(
      "idempotency-key",
      typeof idempotent === "string" ? idempotent : createIdempotencyKey(),
    );
  }
  const response = await fetch(`/api/public/${path.replace(/^\//, "")}`, { ...init, headers, cache: "no-store" });
  const body = await response.json().catch(() => null) as { data?: T; error?: { code?: string; message?: string; requestId?: string } } | null;
  if (!response.ok || !body?.data) {
    throw new ApiError(body?.error?.code ?? "REQUEST_FAILED", body?.error?.message ?? "The request could not be completed.", body?.error?.requestId);
  }
  return body.data;
}
