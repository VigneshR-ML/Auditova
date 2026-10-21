import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type {
  CampaignAnalytics,
  Report,
} from "@/app/_components/auditova-workspace-types";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));

vi.mock("@/lib/api", () => ({ api: apiMock }));

vi.mock("@/app/_components/auth-provider", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useAuth: () => ({
    user: { id: "user-1", email: "owner@auditova.app" },
    loading: false,
    signOut: vi.fn(),
  }),
}));

import { AuditovaPlatform } from "@/app/_components/auditova-platform";
import {
  landingWorkspaceRoute,
  workspaceHref,
  workspaceHrefIsCurrent,
  workspaceRouteFromLocation,
  workspaceRouteFromParts,
  workspaceRouteFromSelection,
  workspaceTabFromQuery,
  type WorkspaceRoute,
} from "@/app/_components/workspace-route";

function reportFixture(): Report {
  return {
    id: "report-7",
    caseId: "case-7",
    version: 1,
    summary: { verdict: "TEST", opportunity: 62, confidence: 54, evidenceCount: 1 },
    freshUntil: "2026-09-29T00:00:00.000Z",
    citationAuditBps: 9500,
    report: {
      top5: [
        {
          title: "Durable route test",
          prosecutor: { citations: ["https://prosecution.example/source"] },
          defense: { citations: ["https://defense.example/source"] },
          evidence: {
            facts: [
              {
                claim: "Prosecution-cited fact",
                url: "https://prosecution.example/source",
                snippet: "Exact source excerpt.",
              },
            ],
          },
        },
      ],
    },
  } as unknown as Report;
}

function visit(url: string) {
  window.history.replaceState(null, "", url);
}

function currentUrl() {
  return `${window.location.pathname}${window.location.search}`;
}

function campaignAnalyticsFixture(): CampaignAnalytics {
  return {
    campaign: {
      id: "campaign-1",
      caseId: "case-7",
      reportId: "report-7",
      slug: "weekly-workflow",
      status: "draft",
      revision: 1,
      content: {
        problemStatement: "Teams need a dependable way to track this work.",
        proposedOutcome: "A shared workflow makes recurring work easier.",
        qualificationQuestion: "Do you own this workflow?",
        responseOptions: ["Yes", "No"],
        privacyUrl: "https://auditova.app/privacy",
      },
      consentConfig: { allowFeedback: true, allowEmail: false },
      analyticsConfig: { allowExplicitCountry: false },
      publishedAt: null,
      updatedAt: "2026-09-29T00:00:00.000Z",
    },
    responseCount: 3,
    responseCounts: { Yes: 2, No: 1 },
    consentedEmailCount: 0,
  };
}

function entitlementFixture() {
  return {
    allowance: 10,
    remaining: 8,
    reserved: 0,
    consumed: 2,
    planCode: "pro",
  };
}

beforeEach(() => {
  Object.defineProperty(window, "scrollTo", { value: vi.fn(), writable: true });
  apiMock.mockImplementation((path: string) => {
    if (path.startsWith("billing/entitlement")) return Promise.resolve(entitlementFixture());
    if (path.startsWith("reports/")) return Promise.resolve(reportFixture());
    if (path.includes("/analytics")) return Promise.resolve(campaignAnalyticsFixture());

    return Promise.resolve([]);
  });
  visit("/");
});

afterEach(() => {
  cleanup();
  apiMock.mockReset();
  visit("/");
});

describe("workspace tab parsing", () => {
  it("restores a research run after a page reload and makes it resumable from the docket", async () => {
    apiMock.mockImplementation((path: string) => {
      if (path === "runs/run-1") return Promise.resolve({ id: "run-1", caseId: "case-1", status: "completed", sourcePlan: [], stages: [], coverageStatus: "complete", artifactId: "report-1", error: null });
      if (path === "billing/entitlement") return Promise.resolve(entitlementFixture());
      return Promise.resolve([]);
    });
    visit("/w/case-1/r/_/c/_?tab=proceedings&run=run-1");
    render(<AuditovaPlatform />);
    await screen.findByRole("heading", { name: "The report is ready." });
    expect(apiMock).toHaveBeenCalledWith("runs/run-1");
    fireEvent.click(screen.getByRole("button", { name: "Return to docket" }));
    fireEvent.click(await screen.findByRole("button", { name: "Resume research run" }));
    expect(currentUrl()).toContain("tab=proceedings&run=run-1");
    await screen.findByRole("heading", { name: "The report is ready." });
    fireEvent.click(screen.getByRole("button", { name: /^New case$/ }));
    expect(currentUrl()).toBe("/w/_/r/_/c/_?tab=new-case");
  });

  it("resolves every documented tab to a real workspace view", () => {
    expect(workspaceRouteFromParts({ tab: null }).view).toBe("docket");
    expect(workspaceRouteFromParts({ tab: "report" }).view).toBe("report");
    expect(workspaceRouteFromParts({ tab: "campaign", campaignId: "campaign-1" }).view).toBe(
      "campaign-analytics",
    );
    expect(workspaceRouteFromParts({ tab: "campaign" }).view).toBe("campaign-editor");
    expect(workspaceRouteFromParts({ tab: "export" }).view).toBe("exports");
    expect(workspaceRouteFromParts({ tab: "campaigns" }).view).toBe("validation");
    expect(workspaceRouteFromParts({ tab: "new-case" }).view).toBe("new-case");
  });

  it("falls back to the docket instead of inventing a tab screen", () => {
    for (const tab of ["claims", "citations", "history", "unknown-tab"]) {
      expect(workspaceRouteFromParts({ tab }).view).toBe("docket");
    }
  });

  it("reads the first tab value and ignores array noise", () => {
    expect(workspaceTabFromQuery({ tab: "exports" })).toBe("exports");
    expect(workspaceTabFromQuery({ tab: ["report", "exports"] })).toBe("report");
    expect(workspaceTabFromQuery({})).toBeNull();
    expect(workspaceTabFromQuery(undefined)).toBeNull();
  });
});

describe("durable workspace URLs", () => {
  it("round-trips selection ids and canonicalizes tab aliases", () => {
    const parsed = workspaceRouteFromLocation({
      pathname: "/w/case-1/r/report-1/c/campaign-1",
      search: "?tab=campaign",
    });

    expect(parsed).toEqual({
      caseId: "case-1",
      reportId: "report-1",
      campaignId: "campaign-1",
      view: "campaign-analytics",
    });
    expect(workspaceHref(parsed!)).toBe("/w/case-1/r/report-1/c/campaign-1?tab=campaign-analytics");
  });

  it("keeps placeholder segments for ids that are not selected yet", () => {
    const route = workspaceRouteFromParts({ caseId: "case-1", tab: "exports" });

    expect(route).toEqual({
      caseId: "case-1",
      reportId: null,
      campaignId: null,
      view: "exports",
    });
    expect(workspaceHref(route)).toBe("/w/case-1/r/_/c/_?tab=exports");
    expect(
      workspaceHrefIsCurrent({ pathname: "/w/case-1/r/_/c/_", search: "?tab=exports" }, route),
    ).toBe(true);
    expect(
      workspaceHrefIsCurrent({ pathname: "/w/case-1/r/_/c/_", search: "?tab=export" }, route),
    ).toBe(false);
  });

  it("upgrades a partial workspace path instead of ignoring it", () => {
    expect(workspaceRouteFromLocation({ pathname: "/w/case-1", search: "?tab=report" })).toEqual({
      caseId: "case-1",
      reportId: null,
      campaignId: null,
      view: "report",
    });
    expect(
      workspaceRouteFromLocation({ pathname: "/w/case-1/r/report-1/c", search: "?tab=campaigns" }),
    ).toEqual({
      caseId: "case-1",
      reportId: "report-1",
      campaignId: null,
      view: "validation",
    });
    expect(workspaceRouteFromLocation({ pathname: "/", search: "" })).toBeNull();
    expect(workspaceRouteFromLocation({ pathname: "/validation/weekly", search: "" })).toBeNull();
  });

  it("preserves untouched ids when a selection changes", () => {
    const route: WorkspaceRoute = {
      caseId: "case-1",
      reportId: "report-1",
      campaignId: "campaign-1",
      view: "docket",
    };

    expect(workspaceRouteFromSelection(route, { campaignId: null })).toEqual({
      caseId: "case-1",
      reportId: "report-1",
      campaignId: null,
      view: "docket",
    });
    expect(landingWorkspaceRoute()).not.toBe(landingWorkspaceRoute());
    expect(landingWorkspaceRoute().view).toBe("landing");
  });
});

describe("workspace tab persistence in the platform", () => {
  it("opens the tab named by the URL instead of the default docket", async () => {
    visit("/w/case-1/r/report-1/c/_?tab=exports");

    render(<AuditovaPlatform />);

    expect(
      await screen.findByRole("heading", { name: "Report artifacts, prepared carefully." }),
    ).toBeInTheDocument();
    expect(currentUrl()).toBe("/w/case-1/r/report-1/c/_?tab=exports");
  });

  it("writes workspace navigation back to the URL and keeps the ids", async () => {
    visit("/w/case-1/r/report-1/c/campaign-1?tab=docket");
    render(<AuditovaPlatform />);

    fireEvent.click(await screen.findByRole("button", { name: "Validation lab" }));
    await waitFor(() =>
      expect(currentUrl()).toBe("/w/case-1/r/report-1/c/campaign-1?tab=validation"),
    );

    fireEvent.click(screen.getByRole("button", { name: "Exports" }));
    await waitFor(() =>
      expect(currentUrl()).toBe("/w/case-1/r/report-1/c/campaign-1?tab=exports"),
    );
  });

  it("replaces a non-canonical tab without adding a history entry", async () => {
    visit("/w/case-1/r/report-1/c/_?tab=export");
    const entries = window.history.length;

    render(
      <AuditovaPlatform
        initialWorkspace={{
          caseId: "case-1",
          reportId: "report-1",
          campaignId: null,
          view: "exports",
        }}
      />,
    );

    await waitFor(() => expect(currentUrl()).toBe("/w/case-1/r/report-1/c/_?tab=exports"));
    expect(window.history.length).toBe(entries);
  });

  it("upgrades a partial entry URL to the full durable route", async () => {
    visit("/w/case-1?tab=exports");
    const entries = window.history.length;

    render(<AuditovaPlatform />);

    await waitFor(() => expect(currentUrl()).toBe("/w/case-1/r/_/c/_?tab=exports"));
    expect(window.history.length).toBe(entries);
    expect(
      await screen.findByRole("heading", { name: "Report artifacts, prepared carefully." }),
    ).toBeInTheDocument();
  });

  it("restores the tab from history", async () => {
    visit("/w/case-1/r/report-1/c/_?tab=exports");
    render(<AuditovaPlatform />);

    fireEvent.click(await screen.findByRole("button", { name: "Validation lab" }));
    await waitFor(() => expect(currentUrl()).toBe("/w/case-1/r/report-1/c/_?tab=validation"));

    visit("/w/case-1/r/report-1/c/_?tab=exports");
    window.dispatchEvent(new PopStateEvent("popstate"));

    expect(
      await screen.findByRole("heading", { name: "Report artifacts, prepared carefully." }),
    ).toBeInTheDocument();
  });

  it("replaces placeholder segments with the ids the API resolves", async () => {
    visit("/w/_/r/_/c/campaign-1?tab=campaign-analytics");
    const entries = window.history.length;

    render(
      <AuditovaPlatform
        initialWorkspace={{
          caseId: null,
          reportId: null,
          campaignId: "campaign-1",
          view: "campaign-analytics",
        }}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Teams need a dependable way to track this work." }),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(currentUrl()).toBe("/w/case-7/r/report-7/c/campaign-1?tab=campaign-analytics"),
    );
    expect(window.history.length).toBe(entries);
  });
});
