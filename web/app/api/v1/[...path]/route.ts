import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_METHODS = new Set(["GET", "POST", "PATCH"]);
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_PROXY_BODY_BYTES = 65_536;
const MAX_PROXY_RESPONSE_BYTES = 1_048_576;

function apiUrl(path: string[]) {
  const base = process.env.AUDITOVA_API_URL;
  if (!base) throw new Error("Research API is not configured for this environment.");
  return `${base.replace(/\/$/, "")}/v1/${path.map(encodeURIComponent).join("/")}`;
}

function hasOversizedContentLength(request: NextRequest, maximum: number) {
  const length = request.headers.get("content-length");
  return Boolean(length && /^\d+$/.test(length) && Number(length) > maximum);
}

function unavailableResponse() {
  return NextResponse.json(
    { error: { code: "SERVICE_UNAVAILABLE", message: "The research service is unavailable." } },
    { status: 503, headers: { "cache-control": "private, no-store" } },
  );
}

export async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  if (!ALLOWED_METHODS.has(request.method)) {
    return NextResponse.json({ error: { code: "METHOD_NOT_ALLOWED", message: "Method not allowed." } }, { status: 405 });
  }
  if (hasOversizedContentLength(request, MAX_PROXY_BODY_BYTES)) {
    return NextResponse.json(
      { error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large." } },
      { status: 413, headers: { "cache-control": "private, no-store" } },
    );
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user) {
      return NextResponse.json({ error: { code: "AUTHENTICATION_REQUIRED", message: "Authentication is required." } }, { status: 401 });
    }
    const { data: sessionData } = await supabase.auth.getSession();
    const accessToken = sessionData.session?.access_token;
    if (!accessToken) {
      return NextResponse.json({ error: { code: "AUTHENTICATION_REQUIRED", message: "Authentication is required." } }, { status: 401 });
    }
    const { path } = await context.params;
    const headers = new Headers();
    headers.set("authorization", `Bearer ${accessToken}`);
    headers.set("accept", "application/json");
    const idempotencyKey = request.headers.get("idempotency-key");
    if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);
    const requestId = request.headers.get("x-request-id");
    if (requestId) headers.set("x-request-id", requestId);
    const body = request.method === "GET" ? undefined : await request.text();
    if (body && new TextEncoder().encode(body).byteLength > MAX_PROXY_BODY_BYTES) {
      return NextResponse.json(
        { error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large." } },
        { status: 413, headers: { "cache-control": "private, no-store" } },
      );
    }
    if (body) headers.set("content-type", "application/json");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    let upstream: Response;
    try {
      upstream = await fetch(`${apiUrl(path)}${request.nextUrl.search}`, {
        method: request.method,
        headers,
        body,
        cache: "no-store",
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
    const advertisedLength = Number(upstream.headers.get("content-length") ?? 0);
    if (advertisedLength > MAX_PROXY_RESPONSE_BYTES) return unavailableResponse();
    const responseBody = await upstream.text();
    if (new TextEncoder().encode(responseBody).byteLength > MAX_PROXY_RESPONSE_BYTES) {
      return unavailableResponse();
    }
    const response = new NextResponse(responseBody, { status: upstream.status });
    response.headers.set("content-type", upstream.headers.get("content-type") ?? "application/json");
    response.headers.set("cache-control", "private, no-store");
    const upstreamRequestId = upstream.headers.get("x-request-id");
    if (upstreamRequestId) response.headers.set("x-request-id", upstreamRequestId);
    return response;
  } catch (error) {
    console.error("api_proxy_failed", { message: error instanceof Error ? error.message : "unknown" });
    return unavailableResponse();
  }
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
