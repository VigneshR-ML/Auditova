import { describe, expect, it } from "vitest";
import {
  workspaceHref,
  workspaceRouteFromLocation,
  workspaceRouteFromParts,
  workspaceRouteFromSelection,
  workspaceRunFromQuery,
} from "@/app/_components/workspace-route";

describe("workspace route", () => {
  it("preserves a research run through refreshes and navigation, and clears it explicitly", () => {
    const route = workspaceRouteFromParts({ caseId: "case-1", tab: "proceedings", runId: workspaceRunFromQuery({ run: "run-1" }) });
    expect(workspaceHref(route)).toBe("/w/case-1/r/_/c/_?tab=proceedings&run=run-1");
    expect(workspaceRouteFromLocation({ pathname: "/w/case-1/r/_/c/_", search: "?tab=proceedings&run=run-1" })).toEqual(route);
    expect(workspaceRouteFromSelection(route, { reportId: "report-1" }).runId).toBe("run-1");
    expect(workspaceRouteFromSelection(route, { runId: null }).runId).toBeNull();
    expect(workspaceRunFromQuery({ run: ["run-1", "run-2"] })).toBe("run-1");
  });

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
