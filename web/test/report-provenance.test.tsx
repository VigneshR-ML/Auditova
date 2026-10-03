import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Report } from "@/app/_components/auditova-workspace-types";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));

vi.mock("@/lib/api", () => ({ api: apiMock }));

vi.mock("@/app/_components/auth-provider", () => ({
  useAuth: () => ({ user: null }),
}));

import { ConnectedReportPage } from "@/app/_components/auditova-live-workspace";

afterEach(() => {
  cleanup();
  apiMock.mockReset();
});

describe("connected report provenance", () => {
  it("renders safe provenance details from the existing fact and debate fields", async () => {
    const report = {
      id: "report-1",
      caseId: "case-1",
      version: 1,
      summary: { verdict: "TEST", opportunity: 62, confidence: 54, evidenceCount: 4 },
      freshUntil: "2026-09-29T00:00:00.000Z",
      citationAuditBps: 9500,
      report: {
        top5: [
          {
            title: "Provenance test",
            prosecutor: {
              citations: [
                "https://www.prosecution.example/research",
                "https://both.example/evidence",
              ],
            },
            defense: {
              citations: [
                "https://defense.example/brief",
                "https://both.example/evidence",
              ],
            },
            evidence: {
              facts: [
                {
                  claim: "Prosecution-cited fact",
                  url: "https://www.prosecution.example/research",
                  snippet: "Exact source excerpt.",
                },
                {
                  claim: "Defense-cited fact",
                  url: "https://defense.example/brief",
                  snippet: "\nDefense source excerpt.\n",
                },
                {
                  claim: "Both-cited fact",
                  url: "https://both.example/evidence",
                  snippet: "   ",
                },
                {
                  claim: "Malformed source fact",
                  url: "javascript:alert(1)",
                  snippet: 42,
                },
              ],
            },
          },
        ],
      },
    } as unknown as Report;

    apiMock.mockResolvedValue(report);
    render(<ConnectedReportPage go={vi.fn()} reportId="report-1" />);

    expect(await screen.findByText("SOURCE / prosecution.example")).toBeInTheDocument();
    expect(screen.getByText("SOURCE / defense.example")).toBeInTheDocument();
    expect(screen.getByText("SOURCE / both.example")).toBeInTheDocument();
    expect(screen.getByText("SOURCE / UNAVAILABLE")).toBeInTheDocument();
    expect(screen.getByText("CITED BY PROSECUTION")).toBeInTheDocument();
    expect(screen.getByText("CITED BY DEFENSE")).toBeInTheDocument();
    expect(screen.getByText("CITED BY BOTH")).toBeInTheDocument();
    expect(screen.getByText("UNCLASSIFIED")).toBeInTheDocument();
    expect(screen.getByText("Exact source excerpt.")).toBeInTheDocument();
    expect(screen.getByText("Defense source excerpt.")).toBeInTheDocument();
    expect(screen.getAllByText("VERBATIM EXCERPT")).toHaveLength(2);

    const sourceLinks = screen.getAllByRole("link", { name: "Open source" });
    expect(sourceLinks).toHaveLength(3);
    expect(sourceLinks[0]).toHaveAttribute(
      "href",
      "https://www.prosecution.example/research",
    );
    expect(sourceLinks[0]).toHaveAttribute("rel", "noopener noreferrer");
    expect(screen.queryByRole("link", { name: /javascript/i })).not.toBeInTheDocument();
  });
});
