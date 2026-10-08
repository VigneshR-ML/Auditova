import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "@/lib/api";

describe("api client", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends authenticated proxy requests with an idempotency key when requested", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: { id: "case-1" } }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(api<{ id: string }>("cases", { method: "POST", body: "{}" }, true)).resolves.toEqual({ id: "case-1" });
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/v1/cases");
    expect(new Headers(options.headers).get("idempotency-key")).toMatch(/^[\da-f-]{36}$/);
  });

  it("surfaces typed API failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({ error: { code: "REPORT_NOT_FOUND", message: "Report not found." } }),
          { status: 404 },
        ),
      ),
    );

    await expect(api("reports/missing")).rejects.toEqual(
      new ApiError("REPORT_NOT_FOUND", "Report not found."),
    );
  });

  it("retries once when the proxy reports a waking backend, reusing the idempotency key", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              error: { code: "SERVICE_UNAVAILABLE", message: "The research service is unavailable." },
            }),
            { status: 503 },
          ),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ data: { ok: true } }), { status: 200 }),
        );
      vi.stubGlobal("fetch", fetchMock);

      const pending = api<{ ok: boolean }>("cases/preflight", { method: "POST", body: "{}" }, true);
      const assertion = expect(pending).resolves.toEqual({ ok: true });
      await vi.advanceTimersByTimeAsync(10_000);
      await assertion;
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const firstKey = new Headers(fetchMock.mock.calls[0][1].headers).get("idempotency-key");
      const secondKey = new Headers(fetchMock.mock.calls[1][1].headers).get("idempotency-key");
      expect(firstKey).toMatch(/^[\da-f-]{36}$/);
      expect(secondKey).toBe(firstKey);
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up after the second unavailable response", async () => {
    vi.useFakeTimers();
    try {
      const unavailable = () =>
        new Response(
          JSON.stringify({
            error: { code: "SERVICE_UNAVAILABLE", message: "The research service is unavailable." },
          }),
          { status: 503 },
        );
      const fetchMock = vi.fn().mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(unavailable());
      vi.stubGlobal("fetch", fetchMock);

      const pending = api("cases/preflight", { method: "POST", body: "{}" });
      const assertion = expect(pending).rejects.toEqual(
        new ApiError("SERVICE_UNAVAILABLE", "The research service is unavailable."),
      );
      await vi.advanceTimersByTimeAsync(10_000);
      await assertion;
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
