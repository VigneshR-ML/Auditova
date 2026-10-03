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
});
