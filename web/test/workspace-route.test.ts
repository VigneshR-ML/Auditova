import { describe, expect, it } from "vitest";
import {
  workspaceHref,
  workspaceRouteFromLocation,
  workspaceRouteFromParts,
} from "@/app/_components/workspace-route";

describe("workspace route", () => {
  it("keeps workspace selections in a durable route with the active tab in the query", () => {
    const href = workspaceHref({
      caseId: "case 1",
      reportId: "report/1",
      campaignId: "campaign-1",
      view: "campaign-analytics",
    });

    expect(href).toBe(
      "/w/case%201/r/report%2F1/c/campaign-1?tab=campaign-analytics",
    );
    expect(
      workspaceRouteFromLocation({
        pathname: "/w/case%201/r/report%2F1/c/campaign-1",
        search: "?tab=campaign-analytics",
      }),
    ).toEqual({
      caseId: "case 1",
      reportId: "report/1",
      campaignId: "campaign-1",
      view: "campaign-analytics",
    });
  });

  it("uses placeholders for an unselected resource and safely defaults an unknown tab", () => {
    expect(
      workspaceRouteFromParts({
        caseId: "_",
        reportId: "report-1",
        campaignId: "_",
        tab: "not-a-workspace-view",
      }),
    ).toEqual({
      caseId: null,
      reportId: "report-1",
      campaignId: null,
      view: "docket",
    });
    expect(
      workspaceRouteFromLocation({ pathname: "/validation/weekly-workflow", search: "" }),
    ).toBeNull();
  });
});
