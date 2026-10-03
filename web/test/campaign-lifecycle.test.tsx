import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CampaignAnalytics,
  CampaignRecord,
} from "@/app/_components/auditova-workspace-types";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));

vi.mock("@/lib/api", () => ({ api: apiMock }));

vi.mock("@/app/_components/auth-provider", () => ({
  useAuth: () => ({ user: null }),
}));

import {
  ConnectedAnalyticsPage,
  ConnectedCampaignEditorPage,
  campaignLifecycle,
  campaignShare,
} from "@/app/_components/auditova-live-workspace";

afterEach(() => {
  cleanup();
  apiMock.mockReset();
});

function campaignAnalytics(
  overrides: Partial<CampaignRecord> = {},
  responseOverrides: Partial<CampaignAnalytics> = {},
): CampaignAnalytics {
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
    ...responseOverrides,
  };
}

describe("campaign lifecycle states", () => {
  it("maps every API status to a display stage", () => {
    expect(campaignLifecycle("draft").state).toBe("draft");
    expect(campaignLifecycle("published").state).toBe("live");
    expect(campaignLifecycle("LIVE").state).toBe("live");
    expect(campaignLifecycle("closed").state).toBe("closed");
    expect(campaignLifecycle("archived").state).toBe("archived");
    expect(campaignLifecycle("retired")).toEqual({
      state: "closed",
      label: "RETIRED",
      tone: "against",
    });
  });

  it("only reports sharing state that the API actually returns", () => {
    expect(campaignShare(null)).toBeNull();
    expect(campaignShare(campaignAnalytics().campaign)).toBeNull();
    expect(
      campaignShare({
        ...campaignAnalytics().campaign,
        shareUrl: "https://auditova.app/validation/weekly-workflow",
        shareStatus: "shared",
      }),
    ).toMatchObject({ state: "shared", label: "SHARED" });
    expect(
      campaignShare({
        ...campaignAnalytics().campaign,
        shareUrl: "https://auditova.app/validation/weekly-workflow",
        shareStatus: "revoked",
        revokedAt: "2026-09-29T00:00:00.000Z",
      }),
    ).toMatchObject({ state: "revoked", label: "REVOKED" });
  });
});

describe("campaign draft constraints", () => {
  it("opens the editor for a draft", async () => {
    apiMock.mockResolvedValue(campaignAnalytics());

    render(
      <ConnectedCampaignEditorPage
        go={vi.fn()}
        reportId="report-1"
        campaignId="campaign-1"
        onOpenCampaign={vi.fn()}
      />,
    );

    expect(await screen.findByRole("button", { name: "Save draft" })).toBeEnabled();
    expect(screen.getByLabelText("Public slug")).toBeDisabled();
  });

  it("keeps a published campaign read-only and never sends an update", async () => {
    apiMock.mockResolvedValue(
      campaignAnalytics({ status: "published", publishedAt: "2026-09-29T00:00:00.000Z" }),
    );

    render(
      <ConnectedCampaignEditorPage
        go={vi.fn()}
        reportId="report-1"
        campaignId="campaign-1"
        onOpenCampaign={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Only drafts can be edited here." }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("live");
    expect(apiMock).toHaveBeenCalledTimes(1);
    expect(apiMock.mock.calls[0][0]).toBe("validation-campaigns/campaign-1/analytics");
  });

  it("fails closed when the lifecycle state cannot be read", async () => {
    apiMock.mockResolvedValue(
      campaignAnalytics({ status: "unrecognised-state" as CampaignRecord["status"] }),
    );

    render(
      <ConnectedCampaignEditorPage
        go={vi.fn()}
        reportId="report-1"
        campaignId="campaign-1"
        onOpenCampaign={vi.fn()}
      />,
    );

    expect(
      await screen.findByRole("heading", { name: "Only drafts can be edited here." }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Problem statement" })).not.toBeInTheDocument();
    expect(apiMock).toHaveBeenCalledTimes(1);
  });
});

describe("campaign action gating", () => {
  it("offers publish only while the campaign is a draft", async () => {
    const publishCalls: unknown[][] = [];
    apiMock.mockImplementation((path: string) => {
      if (path.endsWith("/publish")) {
        publishCalls.push([path]);
        return Promise.resolve({
          ...campaignAnalytics().campaign,
          status: "published",
          publishedAt: "2026-09-29T00:00:00.000Z",
        });
      }

      return Promise.resolve(campaignAnalytics());
    });

    render(
      <ConnectedAnalyticsPage
        go={vi.fn()}
        campaignId="campaign-1"
        onEditDraft={vi.fn()}
      />,
    );

    expect(await screen.findByRole("button", { name: "Publish and share campaign" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Edit draft" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Publish and share campaign" }));

    await waitFor(() => expect(publishCalls).toEqual([["validation-campaigns/campaign-1/publish"]]));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Publish and share campaign" }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("button", { name: "Edit draft" })).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("LIVE");
  });

  it.each([
    ["closed", "CLOSED"],
    ["archived", "ARCHIVED"],
    ["retired", "RETIRED"],
  ])("shows a %s campaign as read-only with no publish, edit, or share actions", async (status, label) => {
    apiMock.mockResolvedValue(campaignAnalytics({ status }));

    render(<ConnectedAnalyticsPage go={vi.fn()} campaignId="campaign-1" />);

    expect(await screen.findByRole("status")).toHaveTextContent(label);
    expect(
      screen.queryByRole("button", { name: "Publish and share campaign" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit draft" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open shared page/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "PUBLIC SHARING" })).not.toBeInTheDocument();
    expect(apiMock).toHaveBeenCalledTimes(1);
  });
});

describe("campaign sharing state", () => {
  it("offers draft edits and no shared page before publishing", async () => {
    const onEditDraft = vi.fn();
    apiMock.mockResolvedValue(campaignAnalytics());

    render(
      <ConnectedAnalyticsPage
        go={vi.fn()}
        campaignId="campaign-1"
        onEditDraft={onEditDraft}
      />,
    );

    expect(await screen.findByRole("button", { name: "Edit draft" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Open shared page/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "PUBLIC SHARING" })).not.toBeInTheDocument();
  });

  it("reports the API share state and hides the shared page once revoked", async () => {
    apiMock.mockResolvedValue(
      campaignAnalytics({
        status: "published",
        publishedAt: "2026-09-29T00:00:00.000Z",
        shareUrl: "https://auditova.app/validation/weekly-workflow",
        shareStatus: "revoked",
        revokedAt: "2026-09-29T00:00:00.000Z",
      }),
    );

    render(<ConnectedAnalyticsPage go={vi.fn()} campaignId="campaign-1" />);

    const sharing = await screen.findByRole("region", { name: "PUBLIC SHARING" });
    await waitFor(() => expect(sharing).toHaveTextContent("Revoked"));
    expect(screen.getAllByText("REVOKED").length).toBeGreaterThan(0);
    expect(screen.queryByRole("link", { name: /Open shared page/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revoke sharing unavailable" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit draft" })).not.toBeInTheDocument();
  });

  it("links the shared page while the API reports it as shared", async () => {
    apiMock.mockResolvedValue(
      campaignAnalytics({
        status: "published",
        publishedAt: "2026-09-29T00:00:00.000Z",
        shareUrl: "https://auditova.app/validation/weekly-workflow",
        shareStatus: "shared",
      }),
    );

    render(<ConnectedAnalyticsPage go={vi.fn()} campaignId="campaign-1" />);

    expect(await screen.findByRole("link", { name: /Open shared page/ })).toHaveAttribute(
      "href",
      "/validation/weekly-workflow",
    );
    expect(screen.getByRole("region", { name: "PUBLIC SHARING" })).toHaveTextContent("Shared");
  });

  it("reports the selection the campaign actually resolved", async () => {
    const onSelectionResolved = vi.fn();
    apiMock.mockResolvedValue(campaignAnalytics());

    render(
      <ConnectedAnalyticsPage
        go={vi.fn()}
        campaignId="campaign-1"
        onSelectionResolved={onSelectionResolved}
      />,
    );

    await waitFor(() =>
      expect(onSelectionResolved).toHaveBeenCalledWith({
        caseId: "case-1",
        reportId: "report-1",
        campaignId: "campaign-1",
      }),
    );
  });
});
