import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REQUEST_TIMEOUT_MS = 15_000;
const MAX_PROXY_BODY_BYTES = 65_536;
const MAX_PROXY_RESPONSE_BYTES = 1_048_576;

function apiUrl(path: string[]) {
  const base = process.env.AUDITOVA_API_URL;
  if (!base) throw new Error("Research API is not configured for this environment.");
  return `${base.replace(/\/$/, "")}/v1/public/${path.map(encodeURIComponent).join("/")}`;
}

export function allowed(path: string[], method: string) {
  if (path.length === 1 && path[0] === "waitlist" && method === "POST") return true;
  if (path.length === 1 && path[0] === "showcase" && method === "GET") return true;
  if (path.length === 2 && path[0] === "validation" && method === "GET") return true;
  if (path.length === 2 && path[0] === "showcase" && method === "GET") return true;
  return path.length === 3 && path[0] === "validation" && path[2] === "responses" && method === "POST";
}

function hasOversizedContentLength(request: NextRequest) {
  const length = request.headers.get("content-length");
  return Boolean(length && /^\d+$/.test(length) && Number(length) > MAX_PROXY_BODY_BYTES);
}

function unavailableResponse() {
  return NextResponse.json(
    { error: { code: "SERVICE_UNAVAILABLE", message: "The research service is unavailable." } },
    { status: 503, headers: { "cache-control": "no-store" } },
  );
}

async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  try {
    const { path } = await context.params;
    if (!allowed(path, request.method)) {
      return NextResponse.json({ error: { code: "NOT_FOUND", message: "Not found." } }, { status: 404 });
    }
    if (hasOversizedContentLength(request)) {
      return NextResponse.json(
        { error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large." } },
        { status: 413, headers: { "cache-control": "no-store" } },
      );
    }
    const headers = new Headers({ accept: "application/json" });
    const origin = request.headers.get("origin");
    if (origin) headers.set("origin", origin);
    const idempotencyKey = request.headers.get("idempotency-key");
    if (idempotencyKey) headers.set("idempotency-key", idempotencyKey);
    const body = request.method === "POST" ? await request.text() : undefined;
    if (body && new TextEncoder().encode(body).byteLength > MAX_PROXY_BODY_BYTES) {
      return NextResponse.json(
        { error: { code: "PAYLOAD_TOO_LARGE", message: "Request body is too large." } },
        { status: 413, headers: { "cache-control": "no-store" } },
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
    response.headers.set("cache-control", "no-store");
    const requestId = upstream.headers.get("x-request-id");
    if (requestId) response.headers.set("x-request-id", requestId);
    return response;
  } catch (error) {
    console.error("public_api_proxy_failed", { message: error instanceof Error ? error.message : "unknown" });
    return unavailableResponse();
  }
}

export const GET = proxy;
export const POST = proxy;
