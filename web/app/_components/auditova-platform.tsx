"use client";

import { CircleCheck, X } from "lucide-react";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AuthProvider, useAuth } from "./auth-provider";
import { CommandPalette } from "./auditova-command-palette";
import { DesignSystemPage } from "./auditova-design-system";
import {
  AuthPage,
  MethodologyPage,
  PricingPage,
  PublicCasePage,
  PublicFooter,
  PublicHeader,
  PublicValidationPage,
  ShowcasePage,
  SourcesPage,
} from "./auditova-public";
import { LandingEmbed } from "./auditova-landing-embed";
import { LandingPage } from "./auditova-landing";
import { AppShell } from "./auditova-workspace-shell";
import {
  ConnectedAccountPage,
  ConnectedAnalyticsPage,
  ConnectedBillingPage,
  ConnectedCampaignEditorPage,
  ConnectedComparePage,
  ConnectedDocketPage,
  ConnectedExportsPage,
  ConnectedNewCasePage,
  ConnectedPrivacyPage,
  ConnectedProceedingsPage,
  ConnectedReportPage,
  ConnectedShowcaseEditorPage,
  ConnectedShowcaseManagerPage,
  ConnectedUsagePage,
  ConnectedValidationPage,
} from "./auditova-live-workspace";
import { APP_VIEWS, type Theme, type View } from "./auditova-types";
import { cx } from "./auditova-ui";
import {
  isSameWorkspaceRoute,
  landingWorkspaceRoute,
  workspaceHref,
  workspaceHrefIsCurrent,
  workspaceRouteFromLocation,
  workspaceRouteFromSelection,
  type WorkspaceRoute,
  type WorkspaceSelection,
} from "./workspace-route";

function initialRouteForHost(): WorkspaceRoute | null {
  if (typeof window === "undefined") return null;

  const locationRoute = workspaceRouteFromLocation(window.location);
  if (window.location.hostname === "app.auditova.cloud" && (!locationRoute || locationRoute.view === "landing")) {
    return { ...landingWorkspaceRoute(), view: "sign-in" };
  }
  return locationRoute;
}

export function Toast({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  return (
    <div className="toast" role="status">
      <CircleCheck size={16} />
      {message}
      <button type="button" onClick={onDismiss} aria-label="Dismiss notification">
        <X size={14} />
      </button>
    </div>
  );
}

function AuditovaApp({ initialWorkspace }: { initialWorkspace?: WorkspaceRoute }) {
  const { user, loading, signOut } = useAuth();
  const [route, setRoute] = useState<WorkspaceRoute>(
    () =>
      initialWorkspace ??
      initialRouteForHost() ??
      landingWorkspaceRoute(),
  );
  const view = route.view;
  const { reportId: activeReportId, campaignId: activeCampaignId } = route;
  const [theme, setTheme] = useState<Theme>("light");
  const [commandOpen, setCommandOpen] = useState(false);
  const [toast, setToast] = useState("");
  const activeRunId = route.runId ?? null;

  /** `push` records a new entry for a user selection; `replace` keeps history. */
  const writeRoute = useCallback((next: WorkspaceRoute, replace: boolean) => {
    if (typeof window === "undefined") return;
    if (workspaceHrefIsCurrent(window.location, next)) return;

    const state = { workspace: next };
    if (replace) window.history.replaceState(state, "", workspaceHref(next));
    else window.history.pushState(state, "", workspaceHref(next));
  }, []);

  function commitRoute(next: WorkspaceRoute, replace = false) {
    setRoute(next);
    writeRoute(next, replace);
  }

  function navigateWorkspace(
    next: View,
    selection: Partial<WorkspaceSelection> = {},
  ) {
    const selected: WorkspaceRoute = {
      ...workspaceRouteFromSelection(route, selection),
      view: next,
    };
    commitRoute(selected);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /**
   * Pages report the case, report, and campaign they actually resolved from the
   * API so the durable route never keeps placeholder segments. The canonical URL
   * is rewritten without adding a history entry.
   */
  function syncSelection(selection: Partial<WorkspaceSelection>) {
    const selected = workspaceRouteFromSelection(route, selection);
    if (isSameWorkspaceRoute(selected, route)) return;

    commitRoute(selected, true);
  }

  function go(next: View, authenticated = false) {
    if (next === "landing" && APP_VIEWS.has(view)) void signOut();
    if (APP_VIEWS.has(next) && !user && !authenticated) {
      openPublicView("sign-in");
      setToast(
        loading
          ? "Checking your session."
          : "Sign in to open your private docket.",
      );
      return;
    }
    if (APP_VIEWS.has(next)) {
      navigateWorkspace(next, next === "new-case"
        ? { caseId: null, reportId: null, campaignId: null, runId: null }
        : next === "campaign-editor" ? { campaignId: null } : {});
      return;
    }
    openPublicView(next);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** Public screens leave the durable workspace route and return to the root URL. */
  function openPublicView(next: View) {
    setRoute({ ...landingWorkspaceRoute(), view: next });
    if (APP_VIEWS.has(view) && typeof window !== "undefined") {
      window.history.pushState({}, "", "/");
    }
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen(true);
      }
      if (event.key === "Escape") setCommandOpen(false);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    function onPopState() {
      const location = workspaceRouteFromLocation(window.location);
      if (!location) {
        setRoute(landingWorkspaceRoute());
        return;
      }
      setRoute(location);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!workspaceRouteFromLocation(window.location)) return;

    writeRoute(route, true);
  }, [route, writeRoute]);

  function openRun(runId: string, caseId: string | null = null) {
    navigateWorkspace("proceedings", { caseId, runId, reportId: null, campaignId: null });
  }

  function openReport(reportId: string | null, caseId: string | null = null) {
    if (!reportId) return;
    navigateWorkspace("report", { caseId, reportId, ...(route.runId ? { runId: null } : {}) });
  }

  function openCampaign(campaign: { id: string; caseId?: string; reportId?: string }) {
    navigateWorkspace("campaign-analytics", {
      caseId: campaign.caseId ?? null,
      reportId: campaign.reportId ?? null,
      campaignId: campaign.id,
    });
  }

  function renderPublic() {
    if (view === "landing") return <LandingEmbed go={go} />;
    if (view === "sign-in" || view === "sign-up") {
      return <AuthPage key={view} go={go} mode={view} />;
    }
    if (view === "validation-public") return <PublicValidationPage />;

    let page: ReactNode = <LandingPage go={go} />;
    if (view === "pricing") page = <PricingPage go={go} />;
    if (view === "methodology") page = <MethodologyPage />;
    if (view === "sources") page = <SourcesPage />;
    if (view === "showcase-public") page = <ShowcasePage go={go} />;
    if (view === "showcase-case") page = <PublicCasePage go={go} />;

    return (
      <>
        <PublicHeader go={go} onOpenCommand={() => setCommandOpen(true)} />
        {page}
        <PublicFooter go={go} />
      </>
    );
  }

  function renderAppPage() {
    switch (view) {
      case "docket":
        return <ConnectedDocketPage go={go} onOpenReport={openReport} runId={activeRunId} />;
      case "new-case":
        return (
          <ConnectedNewCasePage
            go={go}
            onRunCreated={openRun}
            onReportReady={openReport}
          />
        );
      case "proceedings":
        return (
          <ConnectedProceedingsPage
            key={activeRunId ?? "no-run"}
            go={go}
            runId={activeRunId}
            onReportReady={openReport}
          />
        );
      case "report":
        return (
          <ConnectedReportPage
            key={activeReportId ?? "no-report"}
            go={go}
            reportId={activeReportId}
            onSelectionResolved={syncSelection}
          />
        );
      case "compare":
        return <ConnectedComparePage onOpenReport={openReport} go={go} />;
      case "validation":
        return (
          <ConnectedValidationPage go={go} onOpenCampaign={openCampaign} />
        );
      case "campaign-editor":
        return (
          <ConnectedCampaignEditorPage
            go={go}
            reportId={activeReportId}
            campaignId={activeCampaignId}
            onOpenCampaign={openCampaign}
            onSelectionResolved={syncSelection}
          />
        );
      case "campaign-analytics":
        return (
          <ConnectedAnalyticsPage
            key={activeCampaignId ?? "no-campaign"}
            go={go}
            campaignId={activeCampaignId}
            onSelectionResolved={syncSelection}
            onEditDraft={(campaign) =>
              navigateWorkspace("campaign-editor", {
                caseId: campaign.caseId,
                reportId: campaign.reportId,
                campaignId: campaign.id,
              })
            }
          />
        );
      case "showcase-manager":
        return <ConnectedShowcaseManagerPage go={go} />;
      case "showcase-editor":
        return (
          <ConnectedShowcaseEditorPage go={go} reportId={activeReportId} />
        );
      case "exports":
        return <ConnectedExportsPage reportId={activeReportId} go={go} />;
      case "usage":
        return <ConnectedUsagePage go={go} />;
      case "billing":
        return <ConnectedBillingPage go={go} />;
      case "account":
        return <ConnectedAccountPage go={go} />;
      case "privacy":
        return <ConnectedPrivacyPage go={go} />;
      case "design-system":
        return <DesignSystemPage />;
      default:
        return <ConnectedDocketPage go={go} onOpenReport={openReport} runId={activeRunId} />;
    }
  }

  return (
    <div className={cx("auditova-root", theme === "dark" && "theme-dark")}>
      {APP_VIEWS.has(view) && user ? (
        <AppShell
          view={view}
          go={go}
          theme={theme}
          setTheme={setTheme}
          onOpenCommand={() => setCommandOpen(true)}
        >
          {renderAppPage()}
        </AppShell>
      ) : (
        APP_VIEWS.has(view) ? <AuthPage go={go} mode="sign-in" /> : renderPublic()
      )}
      {commandOpen && (
        <CommandPalette close={() => setCommandOpen(false)} go={go} />
      )}
      {toast && <Toast message={toast} onDismiss={() => setToast("")} />}
    </div>
  );
}

export function AuditovaPlatform({ initialWorkspace }: { initialWorkspace?: WorkspaceRoute }) {
  return (
    <AuthProvider>
      <AuditovaApp initialWorkspace={initialWorkspace} />
    </AuthProvider>
  );
}
