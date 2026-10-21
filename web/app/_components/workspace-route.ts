import { APP_VIEWS, type View } from "./auditova-types";

const EMPTY_SELECTION = "_";

export type WorkspaceRoute = {
  runId?: string | null;
  caseId: string | null;
  reportId: string | null;
  campaignId: string | null;
  view: View;
};

export type WorkspaceSelection = Pick<
  WorkspaceRoute,
  "caseId" | "reportId" | "campaignId" | "runId"
>;

export type WorkspaceTabQuery = { tab?: string | string[]; run?: string | string[] } | undefined;

const LANDING_ROUTE: WorkspaceRoute = {
  caseId: null,
  reportId: null,
  campaignId: null,
  view: "landing",
};

/**
 * Only screens that exist in the workspace are aliased. A `?tab` value without a
 * real screen falls back to the docket instead of rendering an invented view.
 */
const WORKSPACE_TAB_ALIASES: Record<string, View> = {
  export: "exports",
  campaigns: "validation",
};

function selectionFromSegment(segment: string | undefined) {
  if (!segment || segment === EMPTY_SELECTION) return null;

  try {
    const value = decodeURIComponent(segment);
    return value && value !== EMPTY_SELECTION ? value : null;
  } catch {
    return null;
  }
}

function selectionSegment(value: string | null) {
  return value ? encodeURIComponent(value) : EMPTY_SELECTION;
}

/**
 * `campaign` is the only alias that depends on the route: an opened campaign
 * shows analytics, while a campaign without an id starts a new draft.
 */
function workspaceView(tab: string | null | undefined, campaignId: string | null): View {
  if (!tab) return "docket";
  if (tab === "campaign") {
    return campaignId ? "campaign-analytics" : "campaign-editor";
  }
  if (APP_VIEWS.has(tab as View)) return tab as View;

  return WORKSPACE_TAB_ALIASES[tab] ?? "docket";
}

export function workspaceTabFromQuery(query: WorkspaceTabQuery) {
  const tab = query?.tab;

  return Array.isArray(tab) ? tab[0] ?? null : tab ?? null;
}

export function workspaceRunFromQuery(query: WorkspaceTabQuery) {
  const run = query?.run;
  return (Array.isArray(run) ? run[0] : run) || null;
}

export function workspaceRouteFromParts({
  caseId,
  reportId,
  campaignId,
  tab,
  runId,
}: {
  caseId?: string;
  reportId?: string;
  campaignId?: string;
  tab?: string | null;
  runId?: string | null;
}): WorkspaceRoute {
  const campaign = selectionFromSegment(campaignId);

  return {
    ...(runId ? { runId } : {}),
    caseId: selectionFromSegment(caseId),
    reportId: selectionFromSegment(reportId),
    campaignId: campaign,
    view: workspaceView(tab, campaign),
  };
}

/**
 * Partial workspace paths are accepted so a case, report, or campaign link is
 * upgraded to the full durable route instead of rendering an invented view.
 */
export function workspaceRouteFromLocation(
  location: Pick<Location, "pathname" | "search">,
): WorkspaceRoute | null {
  const match = location.pathname.match(
    /^\/w\/([^/]+)(?:\/r\/([^/]+))?(?:\/c(?:\/([^/]+))?)?\/?$/,
  );
  if (!match) return null;

  return workspaceRouteFromParts({
    caseId: match[1],
    reportId: match[2],
    campaignId: match[3],
    tab: new URLSearchParams(location.search).get("tab"),
    runId: new URLSearchParams(location.search).get("run"),
  });
}

export function workspaceHref(route: WorkspaceRoute) {
  const search = new URLSearchParams({ tab: route.view });
  if (route.runId) search.set("run", route.runId);
  return `/w/${selectionSegment(route.caseId)}/r/${selectionSegment(route.reportId)}/c/${selectionSegment(route.campaignId)}?${search}`;
}

export function workspaceHrefIsCurrent(
  location: Pick<Location, "pathname" | "search">,
  route: WorkspaceRoute,
) {
  return `${location.pathname}${location.search}` === workspaceHref(route);
}

export function workspaceRouteFromSelection(
  route: WorkspaceRoute,
  selection: Partial<WorkspaceSelection>,
): WorkspaceRoute {
  return {
    ...(route.runId || "runId" in selection ? { runId: "runId" in selection ? selection.runId ?? null : route.runId } : {}),
    caseId: "caseId" in selection ? selection.caseId ?? null : route.caseId,
    reportId: "reportId" in selection ? selection.reportId ?? null : route.reportId,
    campaignId: "campaignId" in selection ? selection.campaignId ?? null : route.campaignId,
    view: route.view,
  };
}

export function isSameWorkspaceRoute(left: WorkspaceRoute, right: WorkspaceRoute) {
  return (
    left.caseId === right.caseId &&
    left.reportId === right.reportId &&
    left.campaignId === right.campaignId &&
    (left.runId ?? null) === (right.runId ?? null) &&
    left.view === right.view
  );
}

export function landingWorkspaceRoute(): WorkspaceRoute {
  return { ...LANDING_ROUTE };
}
