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
} from "@/app/_components/auditova-live-workspace";

afterEach(() => {
  cleanup();
  apiMock.mockReset();
});

function fillStudyDefinition() {
  fireEvent.change(screen.getByLabelText("Primary unknown"), {
    target: { value: "Will teams use the workflow every week?" },
  });
  fireEvent.change(screen.getByLabelText("Success condition"), {
    target: { value: "At least 20 qualified responses in two weeks." },
  });
  fireEvent.change(screen.getByLabelText("Kill condition"), {
    target: { value: "Fewer than five qualified responses in two weeks." },
  });
  fireEvent.change(screen.getByLabelText("Problem statement"), {
    target: { value: "Teams need a dependable way to track this work." },
  });
  fireEvent.change(screen.getByLabelText("Proposed outcome"), {
    target: { value: "A shared workflow makes the recurring work easier." },
  });
  fireEvent.change(screen.getByLabelText("Qualification question"), {
    target: { value: "Do you own this workflow?" },
  });
}

function campaignAnalytics(
  content: Partial<CampaignRecord["content"]> = {},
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
        ...content,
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

describe("campaign study builder", () => {
  it("submits editable response options and preregistered criteria", async () => {
    const onOpenCampaign = vi.fn();
    apiMock.mockResolvedValue({ id: "campaign-1" });
    render(
      <ConnectedCampaignEditorPage
        go={vi.fn()}
        reportId="report-1"
        onOpenCampaign={onOpenCampaign}
      />,
    );

    fillStudyDefinition();
    fireEvent.change(screen.getByLabelText("Response option 1"), {
      target: { value: "Yes, I would use this" },
    });
    fireEvent.change(screen.getByLabelText("Response option 2"), {
      target: { value: "No, not for my team" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add response option" }));
    fireEvent.change(screen.getByLabelText("Response option 3"), {
      target: { value: "I need more information" },
    });

    fireEvent.submit(screen.getByRole("button", { name: "Create draft" }).closest("form")!);

    await waitFor(() => {
      expect(onOpenCampaign).toHaveBeenCalledWith(
        expect.objectContaining({ id: "campaign-1" }),
      );
    });
    const [, request] = apiMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(request.body))).toMatchObject({
      reportId: "report-1",
      content: {
        primaryUnknown: "Will teams use the workflow every week?",
        successCondition: "At least 20 qualified responses in two weeks.",
        killCondition: "Fewer than five qualified responses in two weeks.",
        responseOptions: [
          "Yes, I would use this",
          "No, not for my team",
          "I need more information",
        ],
      },
    });
  });

  it("keeps response controls bounded and blocks empty labels before saving", async () => {
    render(
      <ConnectedCampaignEditorPage
        go={vi.fn()}
        reportId="report-1"
        onOpenCampaign={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Remove response option 1" })).toBeDisabled();
    const addOption = screen.getByRole("button", { name: "Add response option" });
    fireEvent.click(addOption);
    fireEvent.click(addOption);
    fireEvent.click(addOption);
    expect(screen.getAllByLabelText(/Response option \d/)).toHaveLength(5);
    expect(addOption).toBeDisabled();

    fillStudyDefinition();
    fireEvent.change(screen.getByLabelText("Response option 1"), {
      target: { value: "Yes" },
    });
    fireEvent.submit(screen.getByRole("button", { name: "Create draft" }).closest("form")!);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Enter a label for every response option.",
    );
    expect(apiMock).not.toHaveBeenCalled();
  });

  it("shows stored preregistration criteria and omits empty legacy values", async () => {
    apiMock.mockResolvedValueOnce(
      campaignAnalytics({
        primaryUnknown: "Will teams use the workflow every week?",
        successCondition: "At least 20 qualified responses in two weeks.",
        killCondition: "Fewer than five qualified responses in two weeks.",
      }),
    );
    const { unmount } = render(
      <ConnectedAnalyticsPage go={vi.fn()} campaignId="campaign-1" />,
    );

    expect(await screen.findByText("Will teams use the workflow every week?")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "PREREGISTERED TEST" })).toHaveTextContent(
      "At least 20 qualified responses in two weeks.",
    );
    unmount();

    apiMock.mockResolvedValueOnce(
      campaignAnalytics({
        primaryUnknown: " ",
        successCondition: undefined,
        killCondition: "",
      }),
    );
    render(<ConnectedAnalyticsPage go={vi.fn()} campaignId="campaign-1" />);

    await screen.findByText("3 TOTAL");
    expect(screen.queryByRole("region", { name: "PREREGISTERED TEST" })).not.toBeInTheDocument();
  });

  it("loads a draft into the editor and saves through the supported PATCH endpoint", async () => {
    const onOpenCampaign = vi.fn();
    const draft = campaignAnalytics();
    apiMock
      .mockResolvedValueOnce(draft)
      .mockResolvedValueOnce(draft.campaign);

    render(
      <ConnectedCampaignEditorPage
        go={vi.fn()}
        reportId="report-1"
        campaignId="campaign-1"
        onOpenCampaign={onOpenCampaign}
      />,
    );

    expect(await screen.findByRole("button", { name: "Save draft" })).toBeEnabled();
    expect(screen.getByLabelText("Public slug")).toBeDisabled();
    expect(screen.getByText("The existing API does not support changing a campaign slug.")).toBeInTheDocument();

    // The loaded legacy draft has no preregistration, so the researcher adds it
    // before saving. The assertion under test is the supported PATCH request.
    fillStudyDefinition();
    fireEvent.submit(screen.getByRole("button", { name: "Save draft" }).closest("form")!);

    await waitFor(() => expect(onOpenCampaign).toHaveBeenCalledWith(draft.campaign));
    const [path, request] = apiMock.mock.calls[1] as [string, RequestInit];
    expect(path).toBe("validation-campaigns/campaign-1");
    expect(request.method).toBe("PATCH");
    expect(JSON.parse(String(request.body))).not.toHaveProperty("reportId");
    expect(JSON.parse(String(request.body))).not.toHaveProperty("slug");
  });

  it("offers draft edits, but makes unsupported live revocation explicit", async () => {
    const onEditDraft = vi.fn();
    const draft = campaignAnalytics();
    apiMock.mockResolvedValueOnce(draft);
    const { unmount } = render(
      <ConnectedAnalyticsPage
        go={vi.fn()}
        campaignId="campaign-1"
        onEditDraft={onEditDraft}
      />,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Edit draft" }));
    expect(onEditDraft).toHaveBeenCalledWith(draft.campaign);
    expect(screen.getByRole("status")).toHaveTextContent("DRAFT");
    unmount();

    const live = campaignAnalytics();
    live.campaign.status = "published";
    apiMock.mockReset();
    apiMock.mockResolvedValueOnce(live);
    render(<ConnectedAnalyticsPage go={vi.fn()} campaignId="campaign-1" />);

    expect(await screen.findByRole("status")).toHaveTextContent("LIVE");
    expect(screen.getByRole("link", { name: "Open shared page" })).toHaveAttribute(
      "href",
      "/validation/weekly-workflow",
    );
    expect(screen.getByRole("button", { name: "Revoke sharing unavailable" })).toBeDisabled();
    expect(
      screen.getByText("The current API has no revoke, close, or archive endpoint, so public access is not simulated here."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit draft" })).not.toBeInTheDocument();
  });
});
