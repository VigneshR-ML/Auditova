import { describe, expect, it } from "vitest";
import { allowed } from "@/app/api/public/[...path]/route";
import { safeNext } from "@/app/auth/callback/route";

describe("public proxy allowlist", () => {
  it("allows only the public waitlist and showcase collection method pairs", () => {
    expect(allowed(["waitlist"], "POST")).toBe(true);
    expect(allowed(["waitlist"], "GET")).toBe(false);
    expect(allowed(["showcase"], "GET")).toBe(true);
    expect(allowed(["showcase"], "POST")).toBe(false);
  });
});

describe("auth callback destination", () => {
  const origin = "https://auditova.app";

  it("keeps same-origin paths including query and hash", () => {
    expect(safeNext("/docket?case=1#evidence", origin)).toBe(
      "/docket?case=1#evidence",
    );
  });

  it.each([
    "https://example.com",
    "//example.com",
    "/\\example.com",
    "/%5Cexample.com",
    "docket",
  ])("rejects unsafe destination %s", (destination) => {
    expect(safeNext(destination, origin)).toBe("/");
  });
});
