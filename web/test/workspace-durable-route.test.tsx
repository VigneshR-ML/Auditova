import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import type { CampaignAnalytics, CampaignRecord } from "@/app/_components/auditova-workspace-types";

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

import WorkspaceCampaignPage from "@/app/w/[case]/r/[report]/c/[campaign]/page";
import WorkspaceCampaignListPage from "@/app/w/[case]/r/[report]/c/page";
import WorkspaceReportPage from "@/app/w/[case]/r/[report]/page";
import WorkspaceCasePage from "@/app/w/[case]/page";

function campaignFixture(overrides: Partial<CampaignRecord> = {}): CampaignAnalytics {
  return {
    campaign: {
      id: "campaign-1",
      caseId: "case-1",
      reportId: "report-1",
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
      ...overrides,
    },
    responseCount: 3,
    responseCounts: { Yes: 2, No: 1 },
    consentedEmailCount: 0,
  };
}

function currentUrl() {
  return `${window.location.pathname}${window.location.search}`;
}

/**
 * The workspace only rewrites the address bar when it is already on a workspace
 * path, so each case starts from the URL its App Router segment would serve.
 */
function visit(url: string) {
  window.history.replaceState(null, "", url);
}

function requestedPaths() {
  return apiMock.mock.calls.map(([path]) => String(path));
}

beforeEach(() => {
  Object.defineProperty(window, "scrollTo", { value: vi.fn(), writable: true });
  apiMock.mockImplementation((path: string) => {
    if (path.startsWith("billing/entitlement")) {
      return Promise.resolve({
        allowance: 10,
        remaining: 8,
        reserved: 0,
        consumed: 2,
        planCode: "pro",
      });
    }
    if (path.startsWith("validation-campaigns/")) return Promise.resolve(campaignFixture());
    if (path === "validation-campaigns") return Promise.resolve([campaignFixture().campaign]);
    if (path.startsWith("reports/")) {
      return Promise.resolve({
        id: "report-1",
        caseId: "case-1",
        version: 1,
        summary: { verdict: "TEST", opportunity: 62, confidence: 54, evidenceCount: 1 },
        freshUntil: "2026-09-29T00:00:00.000Z",
        citationAuditBps: 9500,
        report: { top5: [] },
      });
    }

    return Promise.resolve([]);
  });
  window.history.replaceState(null, "", "/");
});

afterEach(() => {
  cleanup();
  apiMock.mockReset();
  window.history.replaceState(null, "", "/");
});

describe("durable campaign route", () => {
  it("opens the campaign named by the path and keeps every id in the URL", async () => {
    visit("/w/case-1/r/report-1/c/campaign-1?tab=campaign-analytics");

    render(
      await WorkspaceCampaignPage({
        params: Promise.resolve({
          case: "case-1",
          report: "report-1",
          campaign: "campaign-1",
        }),
        searchParams: Promise.resolve({ tab: "campaign-analytics" }),
      }),
    );

    expect(
      await screen.findByRole("heading", {
        name: "Teams need a dependable way to track this work.",
      }),
    ).toBeInTheDocument();
    expect(requestedPaths()).toContain("validation-campaigns/campaign-1/analytics");
    expect(currentUrl()).toBe("/w/case-1/r/report-1/c/campaign-1?tab=campaign-analytics");
  });

  it("opens the editor for a campaign id carried by the path", async () => {
    visit("/w/case-1/r/report-1/c/campaign-1?tab=campaign-editor");

    render(
      await WorkspaceCampaignPage({
        params: Promise.resolve({
          case: "case-1",
          report: "report-1",
          campaign: "campaign-1",
        }),
        searchParams: Promise.resolve({ tab: "campaign-editor" }),
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "Refine the campaign draft." }),
    ).toBeInTheDocument();
    expect(requestedPaths()).toContain("validation-campaigns/campaign-1/analytics");
    expect(await screen.findByRole("button", { name: "Save draft" })).toBeEnabled();
    expect(currentUrl()).toBe("/w/case-1/r/report-1/c/campaign-1?tab=campaign-editor");
  });

  it("resolves the campaign tab alias against the campaign id in the path", async () => {
    visit("/w/case-1/r/report-1/c/campaign-1?tab=campaign");

    render(
      await WorkspaceCampaignPage({
        params: Promise.resolve({
          case: "case-1",
          report: "report-1",
          campaign: "campaign-1",
        }),
        searchParams: Promise.resolve({ tab: "campaign" }),
      }),
    );

    expect(
      await screen.findByRole("heading", {
        name: "Teams need a dependable way to track this work.",
      }),
    ).toBeInTheDocument();
    expect(currentUrl()).toBe("/w/case-1/r/report-1/c/campaign-1?tab=campaign-analytics");
  });

  it("reads a repeated tab query as the first value only", async () => {
    visit("/w/case-1/r/report-1/c/campaign-1?tab=exports&tab=campaign-analytics");

    render(
      await WorkspaceCampaignPage({
        params: Promise.resolve({
          case: "case-1",
          report: "report-1",
          campaign: "campaign-1",
        }),
        searchParams: Promise.resolve({ tab: ["exports", "campaign-analytics"] }),
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "Report artifacts, prepared carefully." }),
    ).toBeInTheDocument();
    expect(currentUrl()).toBe("/w/case-1/r/report-1/c/campaign-1?tab=exports");
  });

  it("keeps the selected ids when the tab is not a workspace screen", async () => {
    visit("/w/case-1/r/report-1/c/campaign-1?tab=not-a-workspace-view");

    render(
      await WorkspaceCampaignPage({
        params: Promise.resolve({
          case: "case-1",
          report: "report-1",
          campaign: "campaign-1",
        }),
        searchParams: Promise.resolve({ tab: "not-a-workspace-view" }),
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "Your evidence record." }),
    ).toBeInTheDocument();
    expect(currentUrl()).toBe("/w/case-1/r/report-1/c/campaign-1?tab=docket");
  });

  it("replaces the path with the ids the campaign API resolves, without a new entry", async () => {
    visit("/w/case-1/r/report-1/c/campaign-1?tab=campaign-analytics");
    const entries = window.history.length;
    apiMock.mockImplementation((path: string) => {
      if (path.startsWith("validation-campaigns/")) {
        return Promise.resolve(campaignFixture({ caseId: "case-9", reportId: "report-9" }));
      }
      if (path.startsWith("billing/entitlement")) return Promise.resolve(null);

      return Promise.resolve([]);
    });

    render(
      await WorkspaceCampaignPage({
        params: Promise.resolve({
          case: "case-1",
          report: "report-1",
          campaign: "campaign-1",
        }),
        searchParams: Promise.resolve({ tab: "campaign-analytics" }),
      }),
    );

    await waitFor(() =>
      expect(currentUrl()).toBe("/w/case-9/r/report-9/c/campaign-1?tab=campaign-analytics"),
    );
    expect(window.history.length).toBe(entries);
  });
});

describe("partial workspace routes", () => {
  it("passes the report id from the report route", async () => {
    visit("/w/case-1/r/report-1?tab=exports");

    render(
      await WorkspaceReportPage({
        params: Promise.resolve({ case: "case-1", report: "report-1" }),
        searchParams: Promise.resolve({ tab: "exports" }),
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "Report artifacts, prepared carefully." }),
    ).toBeInTheDocument();
    expect(currentUrl()).toBe("/w/case-1/r/report-1/c/_?tab=exports");
  });

  it("starts a new draft from the campaign route without a campaign id", async () => {
    visit("/w/case-1/r/report-1/c?tab=campaign");

    render(
      await WorkspaceCampaignListPage({
        params: Promise.resolve({ case: "case-1", report: "report-1" }),
        searchParams: Promise.resolve({ tab: "campaign" }),
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "Preregister the next test." }),
    ).toBeInTheDocument();
    expect(requestedPaths()).not.toContain("validation-campaigns/campaign-1/analytics");
    expect(currentUrl()).toBe("/w/case-1/r/report-1/c/_?tab=campaign-editor");
  });

  it("upgrades a case-only link into the full durable route", async () => {
    visit("/w/case-1?tab=campaigns");

    render(
      await WorkspaceCasePage({
        params: Promise.resolve({ case: "case-1" }),
        searchParams: Promise.resolve({ tab: "campaigns" }),
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "Test the evidence that matters." }),
    ).toBeInTheDocument();
    expect(requestedPaths()).toContain("validation-campaigns");
    expect(currentUrl()).toBe("/w/case-1/r/_/c/_?tab=validation");
  });

  it("defaults a case link with no tab to the docket", async () => {
    visit("/w/case-1");

    render(
      await WorkspaceCasePage({
        params: Promise.resolve({ case: "case-1" }),
        searchParams: Promise.resolve({}),
      }),
    );

    expect(
      await screen.findByRole("heading", { name: "Your evidence record." }),
    ).toBeInTheDocument();
    expect(currentUrl()).toBe("/w/case-1/r/_/c/_?tab=docket");
  });
});
