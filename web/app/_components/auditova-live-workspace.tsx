"use client";

import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleHelp,
  Download,
  ExternalLink,
  FileText,
  Globe2,
  Lock,
  LogOut,
  Plus,
  Search,
  ShieldCheck,
  Table2,
  Target,
  UserRound,
  X,
} from "lucide-react";
import { useDeferredValue, useEffect, useEffectEvent, useState, type FormEvent, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useAuth } from "./auth-provider";
import { workspaceIdentityFor } from "./workspace-identity";
import { PageHeader } from "./auditova-workspace-shell";
import {
  Button,
  DocumentSection,
  Mark,
  ScoreRule,
  VerdictBadge,
  cx,
} from "./auditova-ui";
import type { View } from "./auditova-types";
import type { WorkspaceSelection } from "./workspace-route";
import {
  apiMessage,
  asVerdict,
  displayDate,
  type CampaignAnalytics,
  type CampaignRecord,
  type CaseCreated,
  type CaseDraft,
  type CaseSummary,
  type ConflictReading,
  type Entitlement,
  type ExportDownload,
  type ExportRecord,
  type KnowledgeGraphEdge,
  type KnowledgeGraphNode,
  type Preflight,
  type Report,
  type ReportComparison,
  type Run,
  type ShowcaseRecord,
  type Usage,
} from "./auditova-workspace-types";

function RecordDetail({ label, children }: { label: string; children: ReactNode }) {
  return <span className="record-detail"><small>{label}</small><span>{children}</span></span>;
}

function readableText(value: unknown) {
  return typeof value === "string" && value.trim() ? value : null;
}

type CampaignLifecycleState = "draft" | "live" | "closed" | "archived";

const CAMPAIGN_LIFECYCLE_STAGES = ["draft", "live", "closed", "archived"] as const;

type CampaignLifecycle = {
  state: CampaignLifecycleState;
  label: string;
  tone: "warning" | "support" | "quiet" | "against";
};

export function campaignLifecycle(status: string): CampaignLifecycle {
  switch (status.toLowerCase()) {
    case "draft":
      return { state: "draft", label: "DRAFT", tone: "warning" };
    case "published":
    case "live":
      return { state: "live", label: "LIVE", tone: "support" };
    case "archived":
      return { state: "archived", label: "ARCHIVED", tone: "quiet" };
    case "closed":
      return { state: "closed", label: "CLOSED", tone: "against" };
    default:
      return { state: "closed", label: status.toUpperCase(), tone: "against" };
  }
}

type CampaignShare = {
  state: "shared" | "revoked";
  label: string;
  tone: "support" | "against";
  url: string | null;
  revokedAt: string | null;
};

/**
 * Public sharing state is displayed only when the API returns it. The campaign
 * projection exposes no sharing metadata today, so the workspace states that
 * limitation instead of simulating a share or revoke control.
 */
export function campaignShare(campaign: CampaignRecord | null | undefined): CampaignShare | null {
  if (!campaign) return null;

  const revokedAt = readableText(campaign.revokedAt);
  const shareStatus = readableText(campaign.shareStatus)?.toLowerCase() ?? null;
  const url = readableText(campaign.shareUrl);
  if (!revokedAt && !shareStatus && !url) return null;

  const revoked = Boolean(revokedAt) || shareStatus === "revoked";

  return {
    state: revoked ? "revoked" : "shared",
    label: revoked ? "REVOKED" : "SHARED",
    tone: revoked ? "against" : "support",
    url,
    revokedAt,
  };
}

function externalSource(value: unknown) {
  if (typeof value !== "string" || !value.trim()) return null;

  try {
    const url = new URL(value.trim());
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      !url.hostname ||
      url.username ||
      url.password
    ) {
      return null;
    }

    return {
      href: url.href,
      hostname: url.hostname.replace(/^www\./i, ""),
    };
  } catch {
    return null;
  }
}

function citationUrls(citations: unknown) {
  return new Set(
    Array.isArray(citations)
      ? citations
          .map((citation) => externalSource(citation)?.href)
          .filter((citation): citation is string => Boolean(citation))
      : [],
  );
}

function citationMark(
  source: ReturnType<typeof externalSource>,
  prosecutionCitations: Set<string>,
  defenseCitations: Set<string>,
) {
  const citedByProsecution = Boolean(source && prosecutionCitations.has(source.href));
  const citedByDefense = Boolean(source && defenseCitations.has(source.href));

  if (citedByProsecution && citedByDefense) {
    return { label: "CITED BY BOTH", tone: "research" as const };
  }
  if (citedByProsecution) {
    return { label: "CITED BY PROSECUTION", tone: "support" as const };
  }
  if (citedByDefense) {
    return { label: "CITED BY DEFENSE", tone: "against" as const };
  }
  return { label: "UNCLASSIFIED", tone: "neutral" as const };
}

export function ConnectedComparePage({
  onOpenReport,
  go,
}: {
  onOpenReport: (reportId: string, caseId?: string) => void;
  go: (view: View) => void;
}) {
  const [limit, setLimit] = useState(0);
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [comparison, setComparison] = useState<ReportComparison | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const reportedCases = cases.filter((item) => item.latestReport);
  const selectedCases = reportedCases.filter((item) =>
    selectedIds.includes(item.latestReport?.id ?? ""),
  );

  useEffect(() => {
    let active = true;
    void Promise.all([api<CaseSummary[]>("cases"), api<Entitlement>("billing/entitlement")])
      .then(([data, entitlement]) => {
        if (!active) return;
        const capabilities = entitlement.capabilities ?? [];
        const maximum = capabilities.includes("compare.10") ? 10 : capabilities.includes("compare.3") ? 3 : 0;
        setLimit(maximum);
        setCases(data);
        setSelectedIds(
          data
            .filter((item) => item.latestReport)
            .slice(0, Math.min(3, maximum))
            .flatMap((item) => item.latestReport?.id ?? []),
        );
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      }).finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (selectedIds.length < 2) {
      return;
    }
    let active = true;
    void api<ReportComparison>("reports/compare", {
      method: "POST",
      body: JSON.stringify({ reportIds: selectedIds }),
    })
      .then((data) => {
        if (active) setComparison(data);
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      });
    return () => {
      active = false;
    };
  }, [selectedIds, attempt]);

  function selectReports(ids: string[]) {
    setError("");
    setComparison(null);
    setSelectedIds(ids);
  }

  const reportById = new Map(
    selectedCases.flatMap((item) =>
      item.latestReport ? [[item.latestReport.id, item] as const] : [],
    ),
  );
  const compared = selectedIds.length >= 2 ? comparison?.reports ?? [] : [];
  const rows = [
    ["Verdict", ...compared.map((item) => item.summary.verdict)],
    ["Opportunity", ...compared.map((item) => `${item.summary.opportunity} / 100`)],
    ["Confidence", ...compared.map((item) => `${item.summary.confidence}%`)],
    ["Evidence", ...compared.map((item) => String(item.summary.evidenceCount))],
    ["Citation audit", ...compared.map((item) => `${item.citationAuditBps / 100}%`)],
    ["Fresh until", ...compared.map((item) => displayDate(item.freshUntil))],
  ];

  return (
    <div className="app-page compare-page">
      <PageHeader
        eyebrow={`COMPARE / ${selectedIds.length} LIVE REPORTS`}
        title="Tradeoffs stay visible."
        description="Comparison uses only immutable reports owned by your account. A higher score never overrides weaker confidence or evidence coverage."
        actions={
          <label className="compare-picker">Add a report (up to {limit})
            <select value="" disabled={loading || selectedIds.length >= limit || selectedIds.length === reportedCases.length}
              onChange={(event) => { if (event.target.value) selectReports([...selectedIds, event.target.value]); }}>
              <option value="">Choose a report</option>
              {reportedCases.filter((item) => !selectedIds.includes(item.latestReport!.id)).map((item) => (
                <option key={item.id} value={item.latestReport!.id}>{item.title}</option>
              ))}
            </select>
          </label>
        }
      />
      {error && <p className="auth-error" role="alert">{error}</p>}
      {error && selectedIds.length >= 2 && <Button tone="secondary" onClick={() => { setError(""); setAttempt((value) => value + 1); }}>Retry comparison</Button>}
      {loading && <p role="status">Loading your reports…</p>}
      {!loading && !error && limit === 0 && <p>Your plan does not include report comparison. <Button tone="secondary" onClick={() => go("billing")}>View plans</Button></p>}
      {!loading && !error && selectedIds.length >= 2 && !comparison && <p role="status">Comparing the selected reports…</p>}
      {!loading && selectedIds.length === 1 && <p role="status">Add one more report to compare. You can compare up to {limit}.</p>}
      {selectedCases.length ? (
        <section className="compare-selection" aria-label="Selected reports">
          {selectedCases.map((item) => (
            <div key={item.id}>
              <span>CASE / {item.id.slice(0, 8).toUpperCase()}</span>
              <b>{item.title}</b>
              <button
                type="button"
                aria-label={`Remove ${item.title} from comparison`}
                onClick={() =>
                  item.latestReport &&
                  selectReports(selectedIds.filter((id) => id !== item.latestReport?.id))
                }
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </section>
      ) : !loading && !error && limit > 0 ? (
        <div className="empty-state">
          <Table2 size={20} />
          <div>
            <b>Two published reports are required.</b>
            <p>
              Reports appear here after the worker publishes immutable results to
              your private docket.
            </p>
            <Button onClick={() => go("docket")}>Open docket</Button>
          </div>
        </div>
      ) : null}
      {compared.length >= 2 && (
        <section className="comparison-table-wrap" role="region" aria-label="Report comparison; scroll horizontally for additional columns" tabIndex={0}>
          <table className="comparison-table">
            <thead>
              <tr>
                <th>DIMENSION</th>
                {compared.map((item) => (
                  <th key={item.id}>
                    <span>V{item.version}</span>
                    <button type="button" onClick={() => onOpenReport(item.id, reportById.get(item.id)?.id)}>
                      {reportById.get(item.id)?.title ??
                        item.id.slice(0, 8).toUpperCase()}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, ...values]) => (
                <tr key={String(label)}>
                  <td>{label}</td>
                  {values.map((value, index) => (
                    <td key={`${label}-${index}`}>
                      {label === "Verdict" ? (
                        <VerdictBadge verdict={asVerdict(String(value))} small />
                      ) : (
                        value
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </div>
  );
}

export function ConnectedAccountPage({ go }: { go: (view: View) => void }) {
  const { user } = useAuth();
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const [error, setError] = useState("");
  const displayName = workspaceIdentityFor(user).name;

  useEffect(() => {
    let active = true;
    void api<Entitlement>("billing/entitlement")
      .then((data) => {
        if (active) setEntitlement(data);
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="app-page account-page">
      <PageHeader
        eyebrow="ACCOUNT / PRIVATE WORKSPACE"
        title="Profile and access."
        description="Your authenticated identity is separate from your tenant-owned cases, reports, and validation data."
      />
      {error && <p className="auth-error" role="alert">{error}</p>}
      <div className="settings-layout">
        <section className="settings-main">
          <SettingsSection
            title="Profile"
            description="Identity comes from your authenticated account. Profile editing is not shown until it is backed by a durable account setting."
          >
            <div className="connected-method">
              <UserRound size={18} />
              <div>
                <b>{displayName}</b>
                <small>{user?.email ?? "No email available"}</small>
              </div>
              <Mark tone="support">AUTHENTICATED</Mark>
            </div>
          </SettingsSection>
          <SettingsSection
            title="Authentication"
            description="This workspace supports email and password authentication only."
          >
            <div className="connected-method">
              <Lock size={18} />
              <div>
                <b>Password sign-in</b>
                <small>
                  {user?.email_confirmed_at
                    ? "Email verified"
                    : "Email verification pending"}
                </small>
              </div>
              <Mark tone={user?.email_confirmed_at ? "support" : "warning"}>
                {user?.email_confirmed_at ? "VERIFIED" : "PENDING"}
              </Mark>
            </div>
          </SettingsSection>
          <SettingsSection
            title="Account data"
            description="Private report exports stay scoped to immutable report versions and signed download links."
          >
            <Button tone="secondary" onClick={() => go("privacy")}>
              <ShieldCheck size={14} /> Privacy and data controls
            </Button>
            <Button tone="quiet" onClick={() => go("exports")}>
              <Download size={14} /> Open export center
            </Button>
          </SettingsSection>
        </section>
        <aside className="settings-aside">
          <span>ACCOUNT STATUS</span>
          <div>
            <b>{entitlement?.planCode.toUpperCase() ?? "LOADING PLAN"}</b>
            <small>
              {entitlement
                ? `${entitlement.remaining} fresh reports remaining`
                : "Checking entitlement"}
            </small>
          </div>
          <div>
            <b>{user?.email_confirmed_at ? "EMAIL VERIFIED" : "EMAIL PENDING"}</b>
            <small>{user?.email ?? "Authenticated account"}</small>
          </div>
          <div>
            <b>PERSONAL WORKSPACE</b>
            <small>All displayed records are tenant scoped.</small>
          </div>
          <Button tone="danger" onClick={() => go("landing")}>
            <LogOut size={14} /> Sign out
          </Button>
        </aside>
      </div>
    </div>
  );
}

export function ConnectedPrivacyPage({ go }: { go: (view: View) => void }) {
  const { user } = useAuth();
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api<CaseSummary[]>("cases")
      .then((data) => {
        if (active) setCases(data);
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      });
    return () => {
      active = false;
    };
  }, []);
  const cachedCases = cases.filter((item) => item.cacheMode === "allow").length;

  return (
    <div className="app-page privacy-page">
      <PageHeader
        eyebrow="PRIVACY / DATA CONTROLS"
        title="See the boundary around your data."
        description="The summary below reflects your authenticated workspace, not a sample case."
      />
      {error && <p className="auth-error" role="alert">{error}</p>}
      <section className="data-classes">
        <header className="record-register-heading"><h2>Data boundaries</h2><span>Private by default</span></header>
        {[
          [
            "ACCOUNT DATA",
            "Tenant-owned account and billing identity",
            "NEVER",
            user?.email ?? "Authenticated account",
          ],
          [
            "PRIVATE CASES",
            "Tenant-owned ideas and unpublished reports",
            "NEVER BY DEFAULT",
            `${cases.length} private cases`,
          ],
          [
            "COMPATIBLE RESEARCH",
            "Sanitized reuse only when a case permits it",
            "NOT IDENTIFYING",
            `${cachedCases} cases allow matching`,
          ],
          [
            "VALIDATION RESPONSES",
            "Campaign-owned consent and response data",
            "NEVER",
            "Separate from source reports",
          ],
          [
            "PUBLIC SHOWCASE",
            "Explicitly moderated, sanitized projections",
            "ONLY WHEN APPROVED",
            "Never automatic",
          ],
        ].map(([category, treatment, publicState, workspaceState]) => (
          <div className="data-class-row" key={category}>
            <div className="record-title"><b>{category}</b><span>{treatment}</span></div>
            <RecordDetail label="Public visibility"><Mark tone={publicState === "NEVER" ? "quiet" : "warning"}>{publicState}</Mark></RecordDetail>
            <RecordDetail label="Workspace state">{workspaceState}</RecordDetail>
          </div>
        ))}
      </section>
      <div className="privacy-split">
        <section>
          <span>YOUR CASES</span>
          <h2>
            {cases.length
              ? `${cases.length} private records in this workspace.`
              : "No private cases yet."}
          </h2>
          <p>
            Each case declares whether compatible sanitized research may be
            considered. Private notes, account identity, and validation responses
            are never included in reusable research.
          </p>
          <Button tone="secondary" onClick={() => go("docket")}>
            Open private docket <ArrowRight size={14} />
          </Button>
        </section>
        <section>
          <span>EXPORTS</span>
          <h2>Report artifacts stay private.</h2>
          <p>
            Exports are generated from immutable report versions. Ready jobs
            issue short-lived signed links and omit restricted evidence, prompts,
            and private notes.
          </p>
          <Button tone="secondary" onClick={() => go("exports")}>
            <Download size={14} /> Open export center
          </Button>
        </section>
      </div>
      <section className="privacy-notice">
        <CircleHelp size={18} />
        <p>
          <b>
            Auditova does not create contact records from public community
            evidence.
          </b>{" "}
          Follow-up contact requires separate, recorded consent.
        </p>
      </section>
    </div>
  );
}

export function ConnectedDocketPage({
  go,
  onOpenReport,
  runId,
}: {
  go: (view: View) => void;
  onOpenReport: (reportId: string, caseId?: string) => void;
  runId?: string | null;
}) {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const deferredSearch = useDeferredValue(search);

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const [caseData, entitlementData] = await Promise.all([
          api<CaseSummary[]>("cases"),
          api<Entitlement>("billing/entitlement").catch(() => null),
        ]);
        if (!active) return;
        setCases(caseData);
        setEntitlement(entitlementData);
      } catch (loadError) {
        if (active) setError(apiMessage(loadError));
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [attempt]);

  const filtered = cases.filter((item) =>
    item.title.toLowerCase().includes(deferredSearch.toLowerCase()),
  );
  return (
    <div className="app-page docket-page">
      <PageHeader
        eyebrow="THE DOCKET / PRIVATE CASES"
        title="Your evidence record."
        description="Live cases, immutable reports, and validation work scoped to your account."
        actions={
          <>
          {runId && <Button tone="secondary" onClick={() => go("proceedings")}>Resume research run</Button>}
          <Button onClick={() => go("new-case")} icon={<Plus size={16} />}>
            Open new case
          </Button>
          </>
        }
      />
      <div className="docket-workbench">
      <aside className="docket-strip" aria-label="Docket summary">
        <span className="docket-summary-label">AT A GLANCE</span>
        <div>
          <span>OPEN CASES</span>
          <b>{cases.filter((item) => !item.latestReport).length}</b>
        </div>
        <div>
          <span>REPORTED</span>
          <b>{cases.filter((item) => item.latestReport).length}</b>
        </div>
        <div>
          <span>PLAN</span>
          <b>{entitlement?.planCode.toUpperCase() ?? "..."}</b>
        </div>
        <div>
          <span>FRESH REPORTS REMAINING</span>
          <b>
            {entitlement?.remaining ?? "..."}{" "}
            <small>/ {entitlement?.allowance ?? "..."}</small>
          </b>
        </div>
        <Button tone="quiet" onClick={() => go("usage")}>
          View usage <ArrowRight size={14} />
        </Button>
      </aside>
      <div className="docket-register">
      <section className="docket-controls">
        <span className="docket-register-label">CASE REGISTER <b>{filtered.length}</b></span>
        <label className="control-search">
          <Search size={16} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search private cases"
            aria-label="Search private cases"
          />
        </label>
      </section>
      {error && (
        <p className="auth-error" role="alert">
          {error}
          {" "}<Button tone="quiet" onClick={() => { setError(""); setLoading(true); setAttempt((value) => value + 1); }}>Retry loading cases</Button>
        </p>
      )}
      {loading ? (
        <p className="section-intro">Loading your private docket...</p>
      ) : error ? null : (
        <section className="docket-table" aria-label="Private case register">
          {filtered.length ? (
            filtered.map((item) => {
              const summary = item.latestReport?.summary;
              return (
                <button
                  type="button"
                  className="docket-row"
                  key={item.id}
                  onClick={() =>
                    item.latestReport && onOpenReport(item.latestReport.id, item.id)
                  }
                  disabled={!item.latestReport}
                >
                  <div className="case-title-cell">
                    <span>CASE / {item.id.slice(0, 8).toUpperCase()}</span>
                    <strong>{item.title}</strong>
                    <span className="case-record-meta">
                      <Mark tone={item.latestReport ? "support" : "warning"}>{item.latestReport ? "REPORTED" : "NOT PUBLISHED"}</Mark>
                      <span>{summary?.evidenceCount ?? "—"} evidence items</span>
                      <span>Updated {displayDate(item.updatedAt)}</span>
                    </span>
                    {!item.latestReport && (
                      <small>RESEARCH NOT YET PUBLISHED</small>
                    )}
                  </div>
                  <span className="case-measures">
                    <span className="case-verdict"><small>Verdict</small>{summary ? <VerdictBadge verdict={asVerdict(summary.verdict)} small /> : <span>Pending</span>}</span>
                    <span className="docket-score"><small>Opportunity</small><b>{summary?.opportunity ?? "—"}{summary && <small>/100</small>}</b></span>
                    <span className="docket-confidence"><small>Confidence</small><b>{summary ? `${summary.confidence}%` : "—"}</b></span>
                  </span>
                  <ChevronRight size={16} />
                </button>
              );
            })
          ) : (
            <div className="empty-state">
              <FileText size={20} />
              <div>
                <b>{search ? "No cases match your search." : "Your first question belongs here."}</b>
                <p>{search ? "Try a different word from the case title." : "Open a case to keep the evidence, questions, and next steps together."}</p>
                {!search && <Button onClick={() => go("new-case")} icon={<Plus size={16} />}>Open new case</Button>}
                {search && <Button tone="secondary" onClick={() => setSearch("")}>Clear search</Button>}
              </div>
            </div>
          )}
        </section>
      )}
      </div>
      </div>
    </div>
  );
}

export function ConnectedNewCasePage({
  go,
  onRunCreated,
  onReportReady,
}: {
  go: (view: View) => void;
  onRunCreated: (runId: string, caseId?: string) => void;
  onReportReady: (reportId: string, caseId?: string) => void;
}) {
  const [draft, setDraft] = useState<CaseDraft>({
    title: "",
    thesis: "",
    customerHint: "",
    geographies: ["US"],
    language: "en",
    constraints: [],
    excludedTerms: [],
    requestedSources: ["openalex", "arxiv", "europe_pmc", "crossref"],
    depth: "full",
    cacheMode: "allow",
  });
  const [preflight, setPreflight] = useState<Preflight | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  function setField<Key extends keyof CaseDraft>(
    key: Key,
    value: CaseDraft[Key],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  async function inspect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      setPreflight(
        await api<Preflight>("cases/preflight", {
          method: "POST",
          body: JSON.stringify(draft),
        }),
      );
    } catch (requestError) {
      setError(apiMessage(requestError));
    } finally {
      setLoading(false);
    }
  }

  async function submit() {
    setLoading(true);
    setError("");
    try {
      const created = await api<CaseCreated>(
        "cases",
        { method: "POST", body: JSON.stringify(draft) },
        true,
      );
      if (created.disposition === "cache_hit" && created.reportId) {
        onReportReady(created.reportId, created.caseId);
        return;
      }
      if (created.runId) onRunCreated(created.runId, created.caseId);
      else setError("The case was created without a research run.");
    } catch (requestError) {
      setError(apiMessage(requestError));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="app-page new-case-page">
      <PageHeader
        eyebrow="OPEN NEW CASE / PRE-FLIGHT"
        title="Start with a claim worth testing."
        description="Review collection policy, cache compatibility, and allowance impact before any research begins."
      />
      <div className="case-steps">
        <span className={!preflight ? "current" : "done"}>
          <b>01</b> CASE INTAKE
        </span>
        <i />
        <span className={preflight ? "current" : ""}>
          <b>02</b> SOURCE PLAN
        </span>
        <i />
        <span>
          <b>03</b> SUBMIT TO COURT
        </span>
      </div>
      {!preflight ? (
        <form className="case-form" onSubmit={inspect}>
          <div className="intake-layout">
          <div className="form-section intake-brief">
            <span>01 / THE QUESTION</span>
            <h2>Define the case.</h2>
            <div className="form-grid">
              <label className="wide">
                Case title
                <input
                  required
                  minLength={3}
                  value={draft.title}
                  onChange={(event) => setField("title", event.target.value)}
                  placeholder="A precise product or workflow claim"
                />
              </label>
              <label className="wide">
                Main idea / thesis
                <textarea
                  required
                  minLength={10}
                  value={draft.thesis}
                  onChange={(event) => setField("thesis", event.target.value)}
                  rows={5}
                  placeholder="Describe the pain, target customer, and claimed outcome."
                />
              </label>
              <label>
                Customer hint
                <input
                  value={draft.customerHint}
                  onChange={(event) =>
                    setField("customerHint", event.target.value)
                  }
                  placeholder="Who has this problem?"
                />
              </label>
            </div>
          </div>
          <div className="form-section intake-scope">
            <span>02 / RESEARCH BOUNDARY</span>
            <h2>Set the scope.</h2>
            <div className="form-grid">
              <label>
                Geography
                <select
                  value={draft.geographies[0]}
                  onChange={(event) =>
                    setField("geographies", [event.target.value])
                  }
                >
                  <option value="US">United States</option>
                  <option value="GB">United Kingdom</option>
                  <option value="GLOBAL">Global English</option>
                </select>
              </label>
              <label>
                Research depth
                <select
                  value={draft.depth}
                  onChange={(event) =>
                    setField("depth", event.target.value as CaseDraft["depth"])
                  }
                >
                  <option value="brief">Brief</option>
                  <option value="full">Full</option>
                  <option value="deep">Deep</option>
                </select>
              </label>
              <label>
                Research privacy
                <select
                  value={draft.cacheMode}
                  onChange={(event) =>
                    setField(
                      "cacheMode",
                      event.target.value as CaseDraft["cacheMode"],
                    )
                  }
                >
                  <option value="allow">Allow compatible private cache</option>
                  <option value="fresh">Require fresh collection</option>
                  <option value="private">Private, never cacheable</option>
                </select>
              </label>
            </div>
          </div>
          </div>
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          <div className="form-actions">
            <Button tone="secondary" onClick={() => go("docket")}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? "Checking policy" : "Review source plan"}{" "}
              <ArrowRight size={15} />
            </Button>
          </div>
        </form>
      ) : (
        <section className="preflight-layout">
          <div>
            <div className="preflight-summary">
              <div>
                <span>CASE DRAFT</span>
                <h2>{draft.title}</h2>
                <p>
                  {draft.geographies.join(", ")} ·{" "}
                  {draft.language.toUpperCase()} · {draft.depth.toUpperCase()}{" "}
                  DEPTH
                </p>
              </div>
              <Mark tone={draft.cacheMode === "private" ? "quiet" : "research"}>
                {draft.cacheMode === "private"
                  ? "PRIVATE"
                  : draft.cacheMode === "fresh"
                    ? "FRESH COLLECTION"
                    : "CACHE ALLOWED"}
              </Mark>
            </div>
            <div className="source-plan">
              <div className="source-plan-head">
                <div>
                  <span>PROPOSED SOURCE PLAN</span>
                  <p>
                    Collection is gated by current policy before quota can be
                    reserved.
                  </p>
                </div>
                <span>
                  {
                    preflight.sourcePlan.filter(
                      (source) => source.status === "enabled",
                    ).length
                  }{" "}
                  ENABLED
                </span>
              </div>
              {preflight.sourcePlan.map((source) => (
                <div className="source-plan-row" key={source.source}>
                  <b>{source.source.replaceAll("_", " ")}</b>
                  <Mark
                    tone={
                      source.status === "enabled"
                        ? "support"
                        : source.status === "contract_required"
                          ? "warning"
                          : "quiet"
                    }
                  >
                    {source.status.replaceAll("_", " ")}
                  </Mark>
                  <span>{source.reason}</span>
                  <small>
                    {source.policyVersion
                      ? `POLICY ${source.policyVersion}`
                      : "—"}
                  </small>
                </div>
              ))}
            </div>
          </div>
          <aside className="preflight-aside">
            <span>BEFORE PROCEEDINGS</span>
            <dl>
              <div>
                <dt>RESEARCH DEPTH</dt>
                <dd>{draft.depth.toUpperCase()}</dd>
              </div>
              <div>
                <dt>FRESH REPORTS REMAINING</dt>
                <dd>
                  {preflight.entitlement.remaining} OF{" "}
                  {preflight.entitlement.allowance}
                </dd>
              </div>
              <div>
                <dt>CACHE STATUS</dt>
                <dd>
                  {preflight.preview.disposition
                    .replaceAll("_", " ")
                    .toUpperCase()}
                </dd>
              </div>
            </dl>
            {error && (
              <p className="auth-error" role="alert">
                {error}
              </p>
            )}
            <Button
              tone="secondary"
              onClick={() => setPreflight(null)}
              disabled={loading}
            >
              Edit case
            </Button>
            <Button onClick={() => void submit()} disabled={loading}>
              {loading
                ? "Submitting"
                : preflight.preview.disposition === "cache_hit"
                  ? "Open cached report"
                  : "Submit to court"}{" "}
              <ArrowRight size={15} />
            </Button>
          </aside>
        </section>
      )}
    </div>
  );
}

export function ConnectedProceedingsPage({
  go,
  runId,
  onReportReady,
}: {
  go: (view: View) => void;
  runId: string | null;
  onReportReady: (reportId: string | null, caseId?: string) => void;
}) {
  const [run, setRun] = useState<Run | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!runId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const next = await api<Run>(`runs/${runId}`);
        if (!active) return;
        setRun(next);
        setError("");
        if (!new Set(["completed", "failed", "cancelled"]).has(next.status))
          timer = setTimeout(() => {
            void load();
          }, 2_500);
      } catch (requestError) {
        // Keep polling through transient backend blips (cold starts, network
        // hiccups) instead of freezing the page on stale data. The next
        // successful poll clears the error.
        if (!active) return;
        setError(apiMessage(requestError));
        timer = setTimeout(() => {
          void load();
        }, 5_000);
      }
    }
    void load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [runId]);

  if (!runId)
    return (
      <div className="app-page proceedings-page">
        <PageHeader
          eyebrow="PROCEEDINGS"
          title="No active proceedings."
          description="Open a case from the docket to inspect its durable research run."
          actions={<Button onClick={() => go("new-case")}>Open a case</Button>}
        />
      </div>
    );
  const stageNames = [
    "queued",
    "preflight",
    "collecting",
    "normalizing",
    "deliberating",
    "judging",
    "publishing",
    "completed",
  ];
  const activeStage = stageNames.includes(run?.status ?? "")
    ? run?.status
    : [...(run?.stages ?? [])].reverse().find((entry) => stageNames.includes(entry.stage))?.stage;
  const activeIndex = activeStage ? stageNames.indexOf(activeStage) : -1;
  const stopped = run?.status === "failed" || run?.status === "cancelled";
  return (
    <div className="app-page proceedings-page">
      <PageHeader
        eyebrow={`RUN / ${runId.slice(0, 8).toUpperCase()}`}
        title={run?.status === "completed" ? "The report is ready." : stopped ? "The research run has stopped." : "The evidence desk is working."}
        description="This record survives refreshes and reports only policy-approved source coverage."
        actions={
          <Button tone="secondary" onClick={() => go("docket")}>
            Return to docket
          </Button>
        }
      />
      <section className="proceedings-status">
        <div>
          <span>CURRENT STAGE</span>
          <h2>{run ? run.status.toUpperCase() : "LOADING"}</h2>
          <p>
            {run?.error?.message ??
              (stopped ? "This run is no longer processing. Its recorded activity is preserved below." : "Stage updates appear here as the research run progresses.")}
          </p>
        </div>
        <div className="proceeding-progress" role="status" aria-live="polite">
          <span>{activeIndex >= 0 ? `STAGE ${activeIndex + 1} OF ${stageNames.length}` : "WAITING FOR A STAGE UPDATE"}</span>
          <div aria-hidden="true">
            {stageNames.map((stage, index) => <i key={stage} className={cx(
              run?.status === "completed" || index < activeIndex ? "done" : undefined,
              index === activeIndex && run?.status !== "completed" ? (stopped ? "stopped" : "active") : undefined,
            )} />)}
          </div>
          <small>{run?.coverageStatus?.replaceAll("_", " ").toUpperCase() ?? "PENDING"} COVERAGE</small>
        </div>
      </section>
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <div className="proceedings-layout">
        <section className="stage-panel">
          <div className="stage-list">
            {stageNames.map((stage, index) => {
              const complete =
                run?.status === "completed" || (activeIndex >= 0 && index < activeIndex);
              const current = activeStage === stage && !complete;
              const failed = stopped && current;
              return (
                <div
                  className={cx(
                    "stage-row",
                    complete ? "complete" : failed ? "failed" : current ? "current" : "pending",
                  )}
                  key={stage}
                >
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <b>{stage.toUpperCase()}</b>
                  <i>
                    {complete ? (
                      <><Check size={14} /><span className="sr-only">Complete</span></>
                    ) : failed ? (
                      run?.status === "cancelled" ? "CANCELLED" : "FAILED"
                    ) : current ? (
                      "IN PROGRESS"
                    ) : (
                      "PENDING"
                    )}
                  </i>
                </div>
              );
            })}
          </div>
          <div className="activity-log">
            <div>
              <span>RUN ACTIVITY</span>
              <small>RUN/{runId.slice(0, 12).toUpperCase()}</small>
            </div>
            {run?.stages.length ? (
              run.stages.map((stage) => (
                <p key={`${stage.sequence}-${stage.stage}`}>
                  {stage.stage.toUpperCase()} — {stage.message}
                </p>
              ))
            ) : (
              <p>Waiting for the worker to claim this run.</p>
            )}
          </div>
        </section>
        <aside className="coverage-panel">
          <div className="coverage-title">
            <span>LIVE SOURCE COVERAGE</span>
            <Mark
              tone={run?.coverageStatus === "complete" ? "support" : "warning"}
            >
              {run?.coverageStatus?.toUpperCase() ?? "PENDING"}
            </Mark>
          </div>
          {!run && <p className="section-intro">Waiting for the source plan.</p>}
          {run && !run.sourcePlan.length && <p className="section-intro">No source coverage recorded yet.</p>}
          {run?.sourcePlan.map((source) => (
            <div className="live-source" key={source.source}>
              <div>
                <b>{source.source.replaceAll("_", " ")}</b>
                <Mark
                  tone={source.status === "enabled" ? "support" : "warning"}
                >
                  {source.status.replaceAll("_", " ")}
                </Mark>
              </div>
              <p>{source.reason}</p>
            </div>
          ))}
          {run?.artifactId && (
            <Button onClick={() => onReportReady(run.artifactId, run.caseId)}>
              Open immutable report <ArrowRight size={15} />
            </Button>
          )}
        </aside>
      </div>
    </div>
  );
}

const LEDGER_VERDICT_FILL: Record<string, string> = {
  BUILD: "var(--green)",
  TEST: "var(--amber)",
  WATCH: "var(--blue)",
  PASS: "var(--red)",
};

function KnowledgeLedgerFigure({
  nodes,
  edges,
  conflicts,
}: {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  conflicts: ConflictReading[];
}) {
  const nodeIds = new Set(nodes.map((node, index) => node.id ?? `node-${index}`));
  const contradictPairs: Array<[string, string]> = [];
  conflicts.forEach((conflict) => {
    const ids = (conflict.pain_ids ?? []).filter(
      (id): id is string => typeof id === "string" && nodeIds.has(id),
    );
    for (let first = 0; first < ids.length; first += 1) {
      for (let second = first + 1; second < ids.length; second += 1) {
        if (contradictPairs.length < 12) contradictPairs.push([ids[first], ids[second]]);
      }
    }
  });
  const versions = Array.from(
    new Set(nodes.map((node) => (typeof node.version === "number" ? node.version : -1))),
  ).sort((a, b) => a - b);
  const columns = new Map<number, number>();
  versions.forEach((version, index) => columns.set(version, 90 + index * 290));
  const counters = new Map<number, number>();
  const placed = nodes.map((node, index) => {
    const version = typeof node.version === "number" ? node.version : -1;
    const order = counters.get(version) ?? 0;
    counters.set(version, order + 1);
    return {
      id: node.id ?? `node-${index}`,
      x: columns.get(version) ?? 380,
      y: 44 + order * 40,
      node,
    };
  });
  const height = Math.max(120, ...placed.map((item) => item.y)) + 44;
  const byId = new Map(placed.map((item) => [item.id, item]));
  const drawn = edges.slice(0, 24).filter((edge) => edge.from && edge.to);
  return (
    <figure className="knowledge-figure">
      {placed.length ? (
        <svg
          viewBox={`0 0 760 ${height}`}
          role="img"
          aria-label="Knowledge graph across report versions"
        >
          {drawn.map((edge, index) => {
            const from = edge.from ? byId.get(edge.from) : undefined;
            const to = edge.to ? byId.get(edge.to) : undefined;
            if (!from || !to) return null;
            return (
              <line
                key={`edge-${index}`}
                x1={from.x}
                y1={from.y}
                x2={to.x}
                y2={to.y}
                stroke="var(--ink-soft)"
                strokeWidth={edge.kind === "superseded_by" ? 2 : 1}
                strokeDasharray={edge.kind === "shares_evidence" ? "5 4" : undefined}
              />
            );
          })}
          {contradictPairs.map(([fromId, toId], index) => {
            const from = byId.get(fromId);
            const to = byId.get(toId);
            if (!from || !to) return null;
            return (
              <line
                key={`conflict-${index}`}
                x1={from.x}
                y1={from.y - 9}
                x2={to.x}
                y2={to.y - 9}
                stroke="var(--amber)"
                strokeWidth={2}
              />
            );
          })}
          {placed.map((item) =>
            item.node.kind === "evidence" ? (
              <g key={item.id}>
                <rect
                  x={item.x - 5}
                  y={item.y - 5}
                  width={10}
                  height={10}
                  fill="var(--ink-soft)"
                />
                <text x={item.x + 12} y={item.y + 3}>
                  {(readableText(item.node.label) ?? "evidence").slice(0, 30)}
                </text>
              </g>
            ) : (
              <g key={item.id}>
                <circle
                  cx={item.x}
                  cy={item.y}
                  r={7}
                  fill={
                    LEDGER_VERDICT_FILL[
                      String(item.node.verdict ?? "").toUpperCase()
                    ] ?? "var(--ink)"
                  }
                />
                <text x={item.x + 14} y={item.y + 3}>
                  {(readableText(item.node.label) ?? "pain").slice(0, 30)}
                </text>
              </g>
            ),
          )}
        </svg>
      ) : (
        <p className="section-intro">
          The knowledge graph starts with the next published version.
        </p>
      )}
      <div className="knowledge-legend">
        <span>
          <i className="legend-dot" /> pain by verdict
        </span>
        <span>
          <i className="legend-tick" /> shared evidence
        </span>
        <span>
          <i className="legend-line" /> superseded by newer run
        </span>
        <span>
          <i className="legend-conflict" /> open contradiction
        </span>
      </div>
    </figure>
  );
}

function CourtroomHearing({ candidate }: { candidate: NonNullable<Report["report"]["top5"]>[number] }) {
  const prosecutor = candidate.prosecutor;
  const defense = candidate.defense;
  const gate = candidate.jev;
  const renderArgument = (
    label: string,
    tone: "support" | "against",
    argument: typeof prosecutor,
  ) => {
    const citations = Array.from(citationUrls(argument?.citations));
    const swot = argument?.swot;
    return (
      <article className={`hearing-side hearing-${tone}`}>
        <header>
          <div>
            <span>{label}</span>
            <b>{argument?.score_1_10?.toFixed(1) ?? "—"}/10</b>
          </div>
          <Mark tone={tone}>{label === "PROSECUTION" ? "SUPPORTS" : "CHALLENGES"}</Mark>
        </header>
        <p className="hearing-claim">
          {readableText(argument?.claim) ?? "This side could not form a provider-backed argument; the deterministic fallback was used."}
        </p>
        <div className="hearing-swot">
          <div>
            <span>WHAT THIS SIDE ADMITS</span>
            {(swot?.strengths ?? []).slice(0, 2).map((item) => <p key={item}>{item}</p>)}
            {!swot?.strengths?.length && <p>Nothing recorded.</p>}
          </div>
          <div>
            <span>WHAT IT LEAVES OPEN</span>
            {(swot?.weaknesses ?? swot?.threats ?? []).slice(0, 2).map((item) => <p key={item}>{item}</p>)}
            {!swot?.weaknesses?.length && !swot?.threats?.length && <p>Nothing recorded.</p>}
          </div>
        </div>
        <div className="hearing-citations">
          <span>EVIDENCE CITED BY THIS SIDE</span>
          {citations.length ? citations.slice(0, 4).map((href) => {
            const source = externalSource(href);
            return source ? <a key={href} href={source.href} target="_blank" rel="noopener noreferrer">{source.hostname}<ExternalLink size={12} /></a> : null;
          }) : <p>No linked exhibit.</p>}
        </div>
      </article>
    );
  };

  return (
    <div className="courtroom-hearing">
      <div className="hearing-intro">
        <div>
          <span>THE HEARING</span>
          <h3>Same exhibits. Opposing readings.</h3>
        </div>
        <p>Every claim below is tied to the evidence packet. The jury does not hide disagreement behind one blended score.</p>
      </div>
      <div className="argument-columns">
        {renderArgument("PROSECUTION", "support", prosecutor)}
        {renderArgument("DEFENSE", "against", defense)}
      </div>
      <div className="jury-ruling">
        <div>
          <span>JURY / WORTH GATE</span>
          <strong>{(gate?.choice ?? "unrecorded").replaceAll("_", " ").toUpperCase()}</strong>
          <p>{gate?.reasons?.[0] ?? "The gate used the recorded evidence and deterministic constraints."}</p>
        </div>
        <div>
          <span>JUDGE / DECISION</span>
          <strong>{candidate.decision ?? "WATCH"}</strong>
          <p>{candidate.why_you ?? candidate.why_now ?? "No additional ruling was recorded."}</p>
        </div>
      </div>
      {candidate.score_breakdown && Object.keys(candidate.score_breakdown).length ? (
        <div className="judge-scorecard">
          <span>JUDGE SCORECARD</span>
          <div>
            {Object.entries(candidate.score_breakdown).map(([label, value]) => (
              <ScoreRule key={label} label={label.replaceAll("_", " ").toUpperCase()} value={Math.round(value * 10) / 10} description="Recorded from the evidence packet." />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ConnectedReportPage({
  go,
  reportId,
  onSelectionResolved,
}: {
  go: (view: View) => void;
  reportId: string | null;
  onSelectionResolved?: (selection: Partial<WorkspaceSelection>) => void;
}) {
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState("");
  const [candidateIndex, setCandidateIndex] = useState(0);
  const resolveSelection = useEffectEvent((selection: Partial<WorkspaceSelection>) => {
    onSelectionResolved?.(selection);
  });
  useEffect(() => {
    if (!reportId) return;
    let active = true;
    void api<Report>(`reports/${reportId}`)
      .then((next) => {
        if (!active) return;
        setReport(next);
        setCandidateIndex(0);
        if (next.caseId) resolveSelection({ caseId: next.caseId });
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      });
    return () => {
      active = false;
    };
  }, [reportId]);
  if (!reportId)
    return (
      <div className="app-page report-page">
        <PageHeader
          eyebrow="REPORT"
          title="Choose an immutable report."
          description="Published reports appear in your private docket after a research run completes."
          actions={<Button onClick={() => go("docket")}>Open docket</Button>}
        />
      </div>
  );
  const candidates = report?.report.top5 ?? [];
  const candidate = candidates[candidateIndex] ?? candidates[0];
  const candidateTitle = candidate?.pain?.title ?? candidate?.title;
  const facts = candidate?.evidence?.facts ?? [];
  const falsifications = candidate?.falsification_criteria ?? [];
  const conflicts = report?.report.conflicts ?? [];
  const epistemic = report?.report.epistemic;
  const knowledge = report?.report.knowledge_graph;
  const ledgerNodes = (knowledge?.nodes ?? []).slice(0, 18);
  const ledgerEdges = (knowledge?.edges ?? []).slice(0, 24);
  const prosecutionCitations = citationUrls(candidate?.prosecutor?.citations);
  const defenseCitations = citationUrls(candidate?.defense?.citations);
  return (
    <div className="app-page report-page">
      <div className="report-header">
        <div>
          <span>IMMUTABLE REPORT / V{report?.version ?? "..."}</span>
          <h1>
             {candidateTitle ?? report?.report.niche ?? "Loading report"}
          </h1>
          <p>
            FRESH UNTIL {report ? displayDate(report.freshUntil) : "..."} ·
            CITATION AUDIT{" "}
            {report ? `${(report.citationAuditBps / 100).toFixed(0)}%` : "..."}
          </p>
        </div>
        <div className="report-actions">
          <Button tone="quiet" onClick={() => go("docket")}>
            Return to docket
          </Button>
          <Button tone="quiet" disabled={!report} onClick={() => go("campaign-editor")}>
            Validate <Target size={14} />
          </Button>
          <Button tone="quiet" disabled={!report} onClick={() => go("exports")}>
            Export <Download size={14} />
          </Button>
          <Button tone="quiet" disabled={!report} onClick={() => go("showcase-editor")}>
            Create showcase <Globe2 size={14} />
          </Button>
        </div>
      </div>
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      {report && (
        <section className="report-document">
          {candidates.length > 1 && (
            <nav className="report-candidate-tabs" aria-label="Ranked opportunities">
              {candidates.map((item, index) => (
                <button
                  type="button"
                  className={cx(index === candidateIndex && "active")}
                  key={`${item.title ?? "opportunity"}-${index}`}
                  onClick={() => setCandidateIndex(index)}
                >
                  <span>#{index + 1}</span>
                   {item.pain?.title ?? item.title ?? `Opportunity ${index + 1}`}
                </button>
              ))}
            </nav>
          )}
          <section className="report-verdict">
            <div>
              <span>VERDICT</span>
              <VerdictBadge verdict={asVerdict(report.summary.verdict)} />
              <p>
                {candidate?.why_now ??
                  "This report records the current evidence set, its limitations, and the next unknown worth testing."}
              </p>
            </div>
            <div className="verdict-metrics">
              <ScoreRule
                label="OPPORTUNITY"
                value={report.summary.opportunity}
                description="Evidence-weighted opportunity, not a guarantee."
              />
              <ScoreRule
                label="CONFIDENCE"
                value={report.summary.confidence}
                tone="warning"
                description="Confidence remains bounded by observed evidence."
              />
            </div>
            <div className="jury-count">
              <span>VERIFIED EXHIBITS</span>
              <b>{report.summary.evidenceCount}</b>
              <small>REPORT VERSION IS IMMUTABLE</small>
            </div>
            <div className="report-verdict-brief">
              <div><span>RECOMMENDED WEDGE</span><p>{candidate?.mvp_idea ?? "No MVP direction recorded."}</p></div>
              <div><span>PRIMARY ICP</span><p>{candidate?.icp ?? "No ICP recorded."}</p></div>
              <div><span>WHY THIS CAN WIN</span><p>{candidate?.why_you ?? "No differentiation claim recorded."}</p></div>
            </div>
          </section>
          <DocumentSection figure="01" title="Evidence record">
            <div className="evidence-list">
              {facts.length ? (
                facts.map((fact, index) => {
                  const source = externalSource(fact.url);
                  const excerpt = readableText(fact.snippet);
                  const citation = citationMark(
                    source,
                    prosecutionCitations,
                    defenseCitations,
                  );

                  return (
                    <article
                      className="evidence-row"
                      key={`${fact.url ?? "fact"}-${index}`}
                    >
                      <div>
                        <span>EXHIBIT {String(index + 1).padStart(3, "0")}</span>
                        <Mark tone="research">REPORTED FACT</Mark>
                      </div>
                      <h3>{readableText(fact.claim) ?? "Evidence claim"}</h3>
                      <div className="evidence-provenance">
                        <span>
                          SOURCE / {source?.hostname ?? "UNAVAILABLE"}
                        </span>
                        <Mark tone={citation.tone}>{citation.label}</Mark>
                      </div>
                      {excerpt && (
                        <blockquote className="evidence-excerpt">
                          <span>VERBATIM EXCERPT</span>
                          <p>{excerpt}</p>
                        </blockquote>
                      )}
                      {source && (
                        <a
                          href={source.href}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Open source <ExternalLink size={14} />
                        </a>
                      )}
                    </article>
                  );
                })
              ) : (
                <p className="section-intro">
                  No redistributable fact excerpts were included in this report
                  artifact.
                </p>
              )}
            </div>
          </DocumentSection>
          {candidate && (
            <DocumentSection figure="02" title="Courtroom hearing">
              <CourtroomHearing candidate={candidate} />
            </DocumentSection>
          )}
          <DocumentSection figure="03" title="Market alternatives">
            <div className="market-alternatives">
              <p className="section-intro">Alternatives are taken from the observed evidence packet. Prices are shown only when a source actually reported them.</p>
              {(candidate?.evidence?.competitors ?? []).length ? (
                <div className="alternative-grid">
                  {(candidate?.evidence?.competitors ?? []).map((competitor, index) => (
                    <article key={`${competitor.name ?? "alternative"}-${index}`}>
                      <span>ALTERNATIVE {String(index + 1).padStart(2, "0")}</span>
                      <h3>{competitor.name ?? "Unnamed workaround"}</h3>
                      <p>{competitor.note ?? competitor.proof ?? "Mentioned in the evidence packet."}</p>
                      {externalSource(competitor.url) && <a href={competitor.url} target="_blank" rel="noopener noreferrer">Open source <ExternalLink size={12} /></a>}
                    </article>
                  ))}
                </div>
              ) : <p className="section-intro">No named alternatives were found. Treat the competitive landscape as an open unknown, not proof of low competition.</p>}
            </div>
          </DocumentSection>
          <DocumentSection figure="04" title="Validation plan">
            {candidate?.validation ? (
              <div className="validation-brief">
                <div><span>HYPOTHESIS</span><p>{candidate.validation.hypothesis}</p></div>
                <div><span>RISKIEST UNKNOWN</span><p>{candidate.validation.riskiest_unknown}</p></div>
                <div><span>METHOD</span><p>{candidate.validation.method}</p></div>
                <div><span>SUCCESS THRESHOLD</span><p>{candidate.validation.success_threshold}</p></div>
                <div><span>AUDIENCE</span><p>{candidate.validation.audience}</p></div>
                <div><span>WINDOW</span><p>{candidate.validation.target_count ?? "—"} responses in {candidate.validation.response_window_days ?? "—"} days</p></div>
              </div>
            ) : <p className="section-intro">No preregistered validation plan was attached to this report.</p>}
          </DocumentSection>
          <DocumentSection figure="05" title="What would prove this wrong">
            {falsifications.length ? (
              <ul className="falsification-list">
                {falsifications.map((criterion, index) => (
                  <li key={`falsification-${index}`}>
                    <span>FALSIFICATION CRITERION {index + 1}</span>
                    {readableText(criterion) ?? ""}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="section-intro">
                This report predates falsification criteria — its verdict
                stands on the recorded evidence alone.
              </p>
            )}
            {epistemic &&
            typeof epistemic.worth_threshold === "number" &&
            typeof epistemic.evidence_threshold === "number" ? (
              <p className="section-intro">
                Judged against worth ≥ {epistemic.worth_threshold} and evidence
                ≥ {epistemic.evidence_threshold}, recorded before evaluation
                {epistemic.recorded_at
                  ? ` on ${displayDate(epistemic.recorded_at)}`
                  : ""}
                .
              </p>
            ) : null}
          </DocumentSection>
          <DocumentSection figure="06" title="Conflict readings">
            {conflicts.length ? (
              <div className="conflict-list">
                {conflicts.map((conflict) => (
                  <article
                    className="evidence-row"
                    key={conflict.id ?? conflict.title ?? "conflict"}
                  >
                    <div>
                      <span>OPEN READING</span>
                      <Mark tone="warning">
                        {(conflict.kind ?? "conflict").replace(/_/g, " ").toUpperCase()}
                      </Mark>
                    </div>
                    <h3>{readableText(conflict.title) ?? "Contradictory readings"}</h3>
                    <p className="section-intro">
                      {readableText(conflict.summary) ?? ""}
                    </p>
                  </article>
                ))}
              </div>
            ) : (
              <p className="section-intro">
                No contradictory readings recorded — nothing in this report
                disagrees with itself on shared evidence.
              </p>
            )}
          </DocumentSection>
          <DocumentSection figure="07" title="Knowledge graph">
            <KnowledgeLedgerFigure nodes={ledgerNodes} edges={ledgerEdges} conflicts={conflicts} />
          </DocumentSection>
        </section>
      )}
    </div>
  );
}


export function ConnectedValidationPage({
  go,
  onOpenCampaign,
}: {
  go: (view: View) => void;
  onOpenCampaign: (campaign: CampaignRecord) => void;
}) {
  const [campaigns, setCampaigns] = useState<CampaignRecord[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    void api<CampaignRecord[]>("validation-campaigns")
      .then((data) => {
        if (active) setCampaigns(data);
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      }).finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="app-page validation-page">
      <PageHeader
        eyebrow="VALIDATION LAB / CAMPAIGNS"
        title="Test the evidence that matters."
        description="Campaign responses remain separate from reports and only aggregate analytics are displayed here."
        actions={
          <Button
            onClick={() => go("campaign-editor")}
            icon={<Plus size={15} />}
          >
            New campaign
          </Button>
        }
      />
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <section className="campaign-table">
        <header className="record-register-heading"><h2>Your experiments</h2><span>{loading ? "Loading" : `${campaigns.length} campaigns`}</span></header>
        {loading ? <p className="record-loading" role="status">Loading campaigns…</p> : error ? null : campaigns.length ? (
          campaigns.map((campaign) => {
            const lifecycle = campaignLifecycle(campaign.status);
            return (
              <button
              type="button"
              className="campaign-row"
              key={campaign.id}
              onClick={() => onOpenCampaign(campaign)}
            >
              <span className="record-title">
                <small>CAMPAIGN / {campaign.id.slice(0, 8).toUpperCase()}</small>
                <b>{campaign.content.problemStatement}</b>
              </span>
              <span className="record-state"><Mark tone={lifecycle.tone}>{lifecycle.label}</Mark></span>
              <span className="record-details">
                <RecordDetail label="Source case">{campaign.caseId.slice(0, 8).toUpperCase()}</RecordDetail>
                <RecordDetail label="Public slug">/{campaign.slug}</RecordDetail>
                <RecordDetail label="Revision">{campaign.revision}</RecordDetail>
                <RecordDetail label="Published">{campaign.publishedAt ? displayDate(campaign.publishedAt) : "Not published"}</RecordDetail>
              </span>
              <ChevronRight size={16} />
            </button>
            );
          })
        ) : (
          <div className="empty-state">
            <Target size={20} />
            <div>
              <b>No validation campaigns yet.</b>
              <p>
                Open an immutable report, then preregister the evidence you need
                to test.
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export function ConnectedCampaignEditorPage({
  go,
  reportId,
  campaignId = null,
  onOpenCampaign,
  onSelectionResolved,
}: {
  go: (view: View) => void;
  reportId: string | null;
  campaignId?: string | null;
  onOpenCampaign: (campaign: CampaignRecord) => void;
  onSelectionResolved?: (selection: Partial<WorkspaceSelection>) => void;
}) {
  const [slug, setSlug] = useState("new-evidence-test");
  const [problemStatement, setProblemStatement] = useState("");
  const [proposedOutcome, setProposedOutcome] = useState("");
  const [qualificationQuestion, setQualificationQuestion] = useState("");
  const [primaryUnknown, setPrimaryUnknown] = useState("");
  const [successCondition, setSuccessCondition] = useState("");
  const [killCondition, setKillCondition] = useState("");
  const [responseOptions, setResponseOptions] = useState(["", ""]);
  const [allowFeedback, setAllowFeedback] = useState(true);
  const [allowEmail, setAllowEmail] = useState(false);
  const [allowExplicitCountry, setAllowExplicitCountry] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadingCampaign, setLoadingCampaign] = useState(Boolean(campaignId));
  const [campaignStatus, setCampaignStatus] = useState<string | null>(null);
  /**
   * Edits are limited to drafts. An unreadable or unknown status stays locked
   * rather than assuming the campaign is still editable.
   */
  const draftEditable =
    !campaignId || (campaignStatus !== null && campaignLifecycle(campaignStatus).state === "draft");
  const resolveSelection = useEffectEvent((selection: Partial<WorkspaceSelection>) => {
    onSelectionResolved?.(selection);
  });

  useEffect(() => {
    if (!campaignId) return;
    let active = true;
    void api<CampaignAnalytics>(`validation-campaigns/${campaignId}/analytics`)
      .then(({ campaign }) => {
        if (!active) return;
        setSlug(campaign.slug);
        setProblemStatement(campaign.content.problemStatement);
        setProposedOutcome(campaign.content.proposedOutcome);
        setQualificationQuestion(campaign.content.qualificationQuestion);
        setPrimaryUnknown(campaign.content.primaryUnknown ?? "");
        setSuccessCondition(campaign.content.successCondition ?? "");
        setKillCondition(campaign.content.killCondition ?? "");
        setResponseOptions(campaign.content.responseOptions);
        setAllowFeedback(campaign.consentConfig.allowFeedback);
        setAllowEmail(campaign.consentConfig.allowEmail);
        setAllowExplicitCountry(campaign.analyticsConfig.allowExplicitCountry);
        setCampaignStatus(campaign.status);
        resolveSelection({
          caseId: campaign.caseId,
          reportId: campaign.reportId,
          campaignId: campaign.id,
        });
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      })
      .finally(() => {
        if (active) setLoadingCampaign(false);
      });
    return () => {
      active = false;
    };
  }, [campaignId]);

  function updateResponseOption(index: number, value: string) {
    setResponseOptions((current) =>
      current.map((option, optionIndex) =>
        optionIndex === index ? value : option,
      ),
    );
  }

  function removeResponseOption(index: number) {
    setResponseOptions((current) =>
      current.length > 2
        ? current.filter((_, optionIndex) => optionIndex !== index)
        : current,
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!campaignId && !reportId) return;
    if (!draftEditable) {
      setError("Only draft campaigns can be edited.");
      return;
    }
    const trimmedResponseOptions = responseOptions.map((option) => option.trim());
    const uniqueResponseOptions = new Set(
      trimmedResponseOptions.map((option) => option.toLocaleLowerCase()),
    );

    if (trimmedResponseOptions.some((option) => !option)) {
      setError("Enter a label for every response option.");
      return;
    }
    if (uniqueResponseOptions.size !== trimmedResponseOptions.length) {
      setError("Response option labels must be distinct.");
      return;
    }
    if (
      primaryUnknown.trim().length < 10 ||
      successCondition.trim().length < 10 ||
      killCondition.trim().length < 10
    ) {
      setError("Describe the primary unknown and both decision criteria in at least 10 characters each.");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const payload = {
        content: {
          problemStatement,
          proposedOutcome,
          qualificationQuestion,
          responseOptions: trimmedResponseOptions,
          privacyUrl: "https://auditova.app/privacy",
          primaryUnknown: primaryUnknown.trim(),
          successCondition: successCondition.trim(),
          killCondition: killCondition.trim(),
        },
        consentConfig: { allowFeedback, allowEmail },
        analyticsConfig: { allowExplicitCountry },
      };
      const campaign = campaignId
        ? await api<CampaignRecord>(`validation-campaigns/${campaignId}`, {
            method: "PATCH",
            body: JSON.stringify(payload),
          })
        : await api<CampaignRecord>(
            "validation-campaigns",
            {
              method: "POST",
              body: JSON.stringify({
                reportId,
                slug,
                ...payload,
              }),
            },
            true,
          );
      onOpenCampaign(campaign);
    } catch (requestError) {
      setError(apiMessage(requestError));
    } finally {
      setSaving(false);
    }
  }
  if (!campaignId && !reportId)
    return (
      <div className="app-page campaign-editor-page">
        <PageHeader
          eyebrow="VALIDATION LAB"
          title="Choose a report first."
          description="Campaigns must reference an immutable report so new responses cannot silently alter prior evidence."
          actions={<Button onClick={() => go("docket")}>Open docket</Button>}
        />
      </div>
    );
  if (loadingCampaign)
    return (
      <div className="app-page campaign-editor-page">
        <PageHeader
          eyebrow="VALIDATION LAB / DRAFT"
          title="Loading campaign draft."
          description="Checking the campaign's current lifecycle state before enabling edits."
        />
      </div>
    );
  if (!draftEditable)
    return (
      <div className="app-page campaign-editor-page">
        <PageHeader
          eyebrow="VALIDATION LAB / EDIT UNAVAILABLE"
          title="Only drafts can be edited here."
          description="This workspace only exposes the campaign update endpoint for draft editing."
          actions={<Button onClick={() => go("validation")}>View campaigns</Button>}
        />
        {campaignStatus && (
          <p className="section-intro" role="status">
            Campaign status is{" "}
            {campaignLifecycle(campaignStatus).label.toLowerCase()}, so editing stays
            unavailable.
          </p>
        )}
        {error && <p className="auth-error" role="alert">{error}</p>}
      </div>
    );
  return (
    <div className="app-page campaign-editor-page">
      <PageHeader
        eyebrow={campaignId ? "VALIDATION LAB / EDIT DRAFT" : "VALIDATION LAB / NEW CAMPAIGN"}
        title={campaignId ? "Refine the campaign draft." : "Preregister the next test."}
        description={
          campaignId
            ? "Changes remain private until you explicitly publish and share the draft."
            : "Interest is not payment. Define the unknown and consent boundary before publishing a public response page."
        }
      />
      <form className="campaign-editor" onSubmit={submit}>
        <div className="form-section">
          <span>01 / EXPERIMENT DEFINITION</span>
          <h2>Decide what would change your mind.</h2>
          <div className="campaign-field">
            <label htmlFor="campaign-slug">Public slug</label>
            <input
              id="campaign-slug"
              required
              pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
              value={slug}
              onChange={(event) => setSlug(event.target.value)}
              disabled={Boolean(campaignId)}
              aria-describedby={campaignId ? "campaign-slug-help" : undefined}
            />
            {campaignId && <small id="campaign-slug-help">The existing API does not support changing a campaign slug.</small>}
          </div>
          <label>
            Primary unknown
            <textarea
              required
              minLength={10}
              value={primaryUnknown}
              onChange={(event) => setPrimaryUnknown(event.target.value)}
              rows={3}
            />
          </label>
          <div className="campaign-field">
            <label htmlFor="success-condition">Success condition</label>
            <textarea
              id="success-condition"
              required
              minLength={10}
              value={successCondition}
              onChange={(event) => setSuccessCondition(event.target.value)}
              aria-describedby="success-condition-help"
              rows={3}
            />
            <small id="success-condition-help">
              Define the result that warrants continuing this test.
            </small>
          </div>
          <div className="campaign-field">
            <label htmlFor="kill-condition">Kill condition</label>
            <textarea
              id="kill-condition"
              required
              minLength={10}
              value={killCondition}
              onChange={(event) => setKillCondition(event.target.value)}
              aria-describedby="kill-condition-help"
              rows={3}
            />
            <small id="kill-condition-help">
              Define the result that warrants stopping this test.
            </small>
          </div>
        </div>
        <div className="form-section">
          <span>02 / PUBLIC RESPONSE PAGE</span>
          <h2>Ask a focused question.</h2>
          <label>
            Problem statement
            <textarea
              required
              minLength={10}
              value={problemStatement}
              onChange={(event) => setProblemStatement(event.target.value)}
              rows={3}
            />
          </label>
          <label>
            Proposed outcome
            <textarea
              required
              minLength={10}
              value={proposedOutcome}
              onChange={(event) => setProposedOutcome(event.target.value)}
              rows={3}
            />
          </label>
          <label>
            Qualification question
            <input
              required
              minLength={5}
              value={qualificationQuestion}
              onChange={(event) => setQualificationQuestion(event.target.value)}
            />
          </label>
          <fieldset className="response-options" aria-describedby="response-options-help">
            <legend>Response options</legend>
            <p id="response-options-help">
              Add 2 to 5 distinct labels for the public response page.
            </p>
            {responseOptions.map((option, index) => (
              <div className="response-option" key={index}>
                <label htmlFor={`response-option-${index}`}>
                  Response option {index + 1}
                  <input
                    id={`response-option-${index}`}
                    required
                    value={option}
                    onChange={(event) => updateResponseOption(index, event.target.value)}
                    placeholder={`Response ${index + 1}`}
                  />
                </label>
                <button
                  type="button"
                  className="response-option-remove"
                  onClick={() => removeResponseOption(index)}
                  disabled={responseOptions.length === 2}
                  aria-label={`Remove response option ${index + 1}`}
                >
                  Remove
                </button>
              </div>
            ))}
            <Button
              tone="secondary"
              className="response-options-add"
              onClick={() =>
                setResponseOptions((current) =>
                  current.length < 5 ? [...current, ""] : current,
                )
              }
              disabled={responseOptions.length === 5}
            >
              Add response option
            </Button>
          </fieldset>
          <fieldset className="response-options">
            <legend>Privacy choices</legend>
            <label>
              <input
                type="checkbox"
                checked={allowFeedback}
                onChange={(event) => setAllowFeedback(event.target.checked)}
              />
              Allow optional written feedback
            </label>
            <label>
              <input
                type="checkbox"
                checked={allowEmail}
                onChange={(event) => setAllowEmail(event.target.checked)}
              />
              Ask for optional follow-up email with separate consent
            </label>
            <label>
              <input
                type="checkbox"
                checked={allowExplicitCountry}
                onChange={(event) => setAllowExplicitCountry(event.target.checked)}
              />
              Allow optional country collection
            </label>
          </fieldset>
        </div>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <Button tone="secondary" onClick={() => go("validation")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Saving" : campaignId ? "Save draft" : "Create draft"} <ArrowRight size={15} />
          </Button>
        </div>
      </form>
    </div>
  );
}

export function ConnectedAnalyticsPage({
  go,
  campaignId,
  onEditDraft,
  onSelectionResolved,
}: {
  go: (view: View) => void;
  campaignId: string | null;
  onEditDraft?: (campaign: CampaignRecord) => void;
  onSelectionResolved?: (selection: Partial<WorkspaceSelection>) => void;
}) {
  const [analytics, setAnalytics] = useState<CampaignAnalytics | null>(null);
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false);
  const lifecycle = analytics ? campaignLifecycle(analytics.campaign.status) : null;
  const share = campaignShare(analytics?.campaign);
  const sharedPageHidden = share?.state === "revoked";
  const preregisteredTest = analytics
    ? [
        { label: "Primary unknown", value: readableText(analytics.campaign.content.primaryUnknown) },
        { label: "Success condition", value: readableText(analytics.campaign.content.successCondition) },
        { label: "Kill condition", value: readableText(analytics.campaign.content.killCondition) },
      ].filter((criterion) => criterion.value)
    : [];
  const resolveSelection = useEffectEvent((selection: Partial<WorkspaceSelection>) => {
    onSelectionResolved?.(selection);
  });
  useEffect(() => {
    if (!campaignId) return;
    let active = true;
    void api<CampaignAnalytics>(`validation-campaigns/${campaignId}/analytics`)
      .then((data) => {
        if (!active) return;
        setAnalytics(data);
        resolveSelection({
          caseId: data.campaign.caseId,
          reportId: data.campaign.reportId,
          campaignId: data.campaign.id,
        });
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      });
    return () => {
      active = false;
    };
  }, [campaignId]);
  async function publish() {
    if (!campaignId) return;
    setPublishing(true);
    setError("");
    try {
      const campaign = await api<CampaignRecord>(
        `validation-campaigns/${campaignId}/publish`,
        { method: "POST" },
      );
      setAnalytics((current) => (current ? { ...current, campaign } : current));
    } catch (requestError) {
      setError(apiMessage(requestError));
    } finally {
      setPublishing(false);
    }
  }
  if (!campaignId)
    return (
      <div className="app-page analytics-page">
        <PageHeader
          eyebrow="VALIDATION LAB"
          title="Choose a campaign."
          description="Analytics are available only to the campaign owner."
          actions={
            <Button onClick={() => go("validation")}>View campaigns</Button>
          }
        />
      </div>
    );
  return (
    <div className="app-page analytics-page">
      <PageHeader
        eyebrow="VALIDATION LAB / AGGREGATE ANALYTICS"
        title={
          analytics?.campaign.content.problemStatement ?? "Loading campaign"
        }
        description="Individual feedback and contact data are never shown in aggregate analytics."
        actions={
          <div className="form-actions">
            {lifecycle?.state === "draft" && (
              <Button onClick={() => void publish()} disabled={publishing}>
                {publishing ? "Publishing" : "Publish and share campaign"}
              </Button>
            )}
            {analytics && lifecycle?.state === "draft" && onEditDraft && (
              <Button tone="secondary" onClick={() => onEditDraft(analytics.campaign)}>
                Edit draft
              </Button>
            )}
            {analytics && lifecycle?.state === "live" && !sharedPageHidden && (
              <a
                className="button button-secondary"
                href={`/validation/${analytics.campaign.slug}`}
                target="_blank"
                rel="noreferrer"
              >
                Open shared page <ExternalLink size={14} />
              </a>
            )}
            <Button tone="secondary" onClick={() => go("validation")}>
              All campaigns
            </Button>
          </div>
        }
      />
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      {analytics && (
        <>
          <section className="campaign-lifecycle" aria-labelledby="campaign-lifecycle-title">
            <header>
              <div>
                <span id="campaign-lifecycle-title">CAMPAIGN LIFECYCLE</span>
                <p>
                  {lifecycle?.state === "draft" && "Private draft. Edit it before publishing a public response page."}
                  {lifecycle?.state === "live" && "Live campaigns accept public responses through the shared page."}
                  {lifecycle?.state === "closed" && "This campaign is closed. The current API exposes no reopen control."}
                  {lifecycle?.state === "archived" && "This campaign is archived. The current API exposes no restore control."}
                </p>
              </div>
              {lifecycle && (
                <span role="status" aria-live="polite">
                  <Mark tone={lifecycle.tone}>{lifecycle.label}</Mark>
                </span>
              )}
            </header>
            <ol aria-label="Campaign lifecycle stages">
              {CAMPAIGN_LIFECYCLE_STAGES.map((stage) => (
                <li
                  key={stage}
                  className={cx(
                    lifecycle?.state === stage && "current",
                    lifecycle?.state
                      ? CAMPAIGN_LIFECYCLE_STAGES.indexOf(stage) <
                          CAMPAIGN_LIFECYCLE_STAGES.indexOf(lifecycle.state) &&
                          "complete"
                      : undefined,
                  )}
                >
                  {stage.toUpperCase()}
                </li>
              ))}
            </ol>
            {lifecycle?.state === "live" && !sharedPageHidden && (
              <div className="campaign-lifecycle-unavailable">
                <Button tone="secondary" disabled>
                  Revoke sharing unavailable
                </Button>
                <p id="revoke-sharing-help">
                  The current API has no revoke, close, or archive endpoint, so public access is not simulated here.
                </p>
              </div>
            )}
            {sharedPageHidden && (
              <div className="campaign-lifecycle-unavailable">
                <Mark tone={share?.tone ?? "against"}>{share?.label ?? "REVOKED"}</Mark>
                <p id="sharing-revoked-help">
                  Public sharing is revoked for this campaign, so its shared page is
                  not linked here. {share?.revokedAt ? `Revoked ${displayDate(share.revokedAt)}.` : null}
                </p>
              </div>
            )}
          </section>
          {share && (
            <section
              className="analytics-panel campaign-sharing"
              aria-labelledby="campaign-sharing-title"
            >
              <header>
                <span id="campaign-sharing-title">PUBLIC SHARING</span>
                <Mark tone={share.tone}>{share.label}</Mark>
              </header>
              <dl>
                <div>
                  <dt>State</dt>
                  <dd>{share.state === "revoked" ? "Revoked" : "Shared"}</dd>
                </div>
                <div>
                  <dt>Published</dt>
                  <dd>
                    {analytics.campaign.publishedAt
                      ? displayDate(analytics.campaign.publishedAt)
                      : "Not published"}
                  </dd>
                </div>
                {share.url && (
                  <div>
                    <dt>Shared link</dt>
                    <dd>{share.url}</dd>
                  </div>
                )}
                {share.revokedAt && (
                  <div>
                    <dt>Revoked</dt>
                    <dd>{displayDate(share.revokedAt)}</dd>
                  </div>
                )}
              </dl>
              <p>
                Sharing state is shown only because the API returned it. No revoke
                control is offered from this workspace.
              </p>
            </section>
          )}
          <section className="analytics-summary">
            <div>
              <span>RESPONSES</span>
              <b>{analytics.responseCount}</b>
              <small>Recorded responses</small>
            </div>
            <div>
              <span>CONSENTED EMAIL</span>
              <b>{analytics.consentedEmailCount}</b>
              <small>Separate contact consent</small>
            </div>
            <div>
              <span>STATUS</span>
              <b>{lifecycle?.label ?? analytics.campaign.status.toUpperCase()}</b>
              <small>Revision {analytics.campaign.revision}</small>
            </div>
          </section>
          {preregisteredTest.length > 0 && (
            <section
              className="analytics-panel preregistered-test"
              aria-labelledby="preregistered-test-title"
            >
              <header>
                <span id="preregistered-test-title">PREREGISTERED TEST</span>
              </header>
              <dl>
                {preregisteredTest.map((criterion) => (
                  <div key={criterion.label}>
                    <dt>{criterion.label}</dt>
                    <dd>{criterion.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
          <section className="analytics-panel response-summary">
            <header>
              <span>RESPONSE MIX</span>
              <b>{analytics.responseCount} TOTAL</b>
            </header>
            {Object.entries(analytics.responseCounts).map(([answer, count]) => (
              <div key={answer}>
                <span>{answer}</span>
                <b>{count}</b>
              </div>
            ))}
            <p>
              Response counts are E5 engagement evidence. They are not payment
              evidence.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

export function ConnectedExportsPage({ reportId, go }: { reportId: string | null; go: (view: View) => void }) {
  const [exports, setExports] = useState<ExportRecord[]>([]);
  const [format, setFormat] = useState("");
  const [formats, setFormats] = useState<string[]>([]);
  const [planLoading, setPlanLoading] = useState(true);
  const [planError, setPlanError] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  async function load() {
    try {
      setExports(await api<ExportRecord[]>("exports"));
    } catch (requestError) {
      setError(apiMessage(requestError));
    }
  }
  useEffect(() => {
    let active = true;
    void api<Entitlement>("billing/entitlement").then((entitlement) => {
      if (!active) return;
      const allowed = ["csv", "json"].filter(value => entitlement.capabilities?.includes(`export.${value}`));
      setFormats(allowed);
      setFormat(allowed[0] ?? "");
    }).catch(() => {
      if (active) setPlanError("We could not verify your export permissions. Reload to try again. Existing downloads remain available.");
    }).finally(() => { if (active) setPlanLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    let active = true;
    void api<ExportRecord[]>("exports")
      .then((data) => {
        if (active) setExports(data);
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      }).finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (!exports.some((job) => job.status === "queued" || job.status === "processing")) {
      return;
    }
    const timer = window.setInterval(() => void load(), 3_000);
    return () => window.clearInterval(timer);
  }, [exports]);
  async function create() {
    if (!reportId) {
      setError("Open a report before creating an export.");
      return;
    }
    if (creating || !formats.includes(format)) return;
    setCreating(true);
    setError("");
    try {
      await api(
        `reports/${reportId}/exports`,
        { method: "POST", body: JSON.stringify({ format }) },
        true,
      );
      await load();
    } catch (requestError) {
      setError(apiMessage(requestError));
    } finally {
      setCreating(false);
    }
  }
  async function download(job: ExportRecord) {
    setDownloadingId(job.id);
    setError("");
    try {
      const delivery = await api<ExportDownload>(`exports/${job.id}/download`);
      window.location.assign(delivery.url);
    } catch (requestError) {
      setError(apiMessage(requestError));
    } finally {
      setDownloadingId(null);
    }
  }
  return (
    <div className="app-page exports-page">
      <PageHeader
        eyebrow="EXPORT CENTER / PRIVATE JOBS"
        title="Report artifacts, prepared carefully."
        description={reportId ? "Create a CSV or JSON file of this report. Your existing downloads stay below." : "Choose a report from your docket to create an export, or download a prepared file below."}
        actions={
          reportId ? planLoading ? <span role="status">Checking export permissions…</span> : planError ? null : !formats.length ? <Button onClick={() => go("billing")}>View export plans</Button> : <div className="form-actions">
            <select
              aria-label="Export format"
              value={format}
              onChange={(event) => setFormat(event.target.value)}
              >
                {formats.map(value => <option key={value} value={value}>{value.toUpperCase()}</option>)}
              </select>
            <Button onClick={() => void create()} disabled={creating}>
              {creating ? "Creating" : "Create export"}
            </Button>
          </div> : <Button onClick={() => go("docket")}>Choose a report <ArrowRight size={15} /></Button>
        }
      />
      {planError && <p className="auth-error" role="alert">{planError}</p>}
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <section className="export-table">
        <header className="record-register-heading"><h2>Prepared files</h2><span>{loading ? "Loading" : `${exports.length} export jobs`}</span></header>
        {loading ? <p className="record-loading" role="status">Loading export jobs…</p> : exports.length ? (
          exports.map((job) => (
            <div className="export-row" key={job.id}>
              <div className="record-title">
                <small>REPORT / {job.reportId.slice(0, 8).toUpperCase()}</small>
                <b>{job.format.toUpperCase()} export</b>
              </div>
              <span className="record-state"><Mark tone={job.status === "ready" ? "support" : job.status === "failed" ? "against" : "warning"}>{job.status.toUpperCase()}</Mark></span>
              <div className="record-details">
                <RecordDetail label="Created">{displayDate(job.createdAt)}</RecordDetail>
                <RecordDetail label="Expires">{job.expiresAt ? displayDate(job.expiresAt) : "Not scheduled"}</RecordDetail>
              </div>
              <Button
                tone="quiet"
                onClick={() => void download(job)}
                disabled={job.status !== "ready" || downloadingId === job.id}
              >
                {downloadingId === job.id ? (
                  "Preparing"
                ) : (
                  <>
                    <Download size={14} /> Download
                  </>
                )}
              </Button>
            </div>
          ))
        ) : error ? null : (
          <div className="empty-state">
            <Download size={20} />
            <div>
              <b>No export jobs yet.</b>
              <p>Choose an immutable report and create a private export job.</p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export function ConnectedShowcaseManagerPage({ go }: { go: (view: View) => void }) {
  const [entries, setEntries] = useState<ShowcaseRecord[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    void api<ShowcaseRecord[]>("showcase")
      .then((data) => {
        if (active) setEntries(data);
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      }).finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="app-page showcase-manager-page">
      <PageHeader
        eyebrow="SHOWCASE / PUBLICATION CONTROLS"
        title="Release a case for scrutiny."
        description="Only a sanitized projection can be published after internal moderation."
        actions={
          <Button
            onClick={() => go("showcase-editor")}
            icon={<Plus size={15} />}
          >
            Create entry
          </Button>
        }
      />
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <section className="showcase-manager-table">
        <header className="record-register-heading"><h2>Publication register</h2><span>{loading ? "Loading" : `${entries.length} entries`}</span></header>
        {loading ? <p className="record-loading" role="status">Loading showcase entries…</p> : error ? null : entries.length ? (
          entries.map((entry) => (
            <div className="showcase-manager-row" key={entry.id}>
              <div className="record-title"><small>PUBLIC PROJECTION</small><b>{entry.content.title}</b></div>
              <div className="record-details">
                <RecordDetail label="Source report">{entry.reportId.slice(0, 8).toUpperCase()}</RecordDetail>
                <RecordDetail label="Public slug">/{entry.slug}</RecordDetail>
                <RecordDetail label="Moderation"><Mark tone={entry.moderationStatus === "approved" ? "support" : entry.moderationStatus === "rejected" ? "against" : "warning"}>{entry.moderationStatus.toUpperCase()}</Mark></RecordDetail>
                <RecordDetail label="Publication"><Mark tone={entry.publicationStatus === "published" ? "research" : "quiet"}>{entry.publicationStatus.toUpperCase()}</Mark></RecordDetail>
                <RecordDetail label="Updated">{displayDate(entry.updatedAt)}</RecordDetail>
              </div>
            </div>
          ))
        ) : (
          <div className="empty-state">
            <Globe2 size={20} />
            <div>
              <b>No showcase entries yet.</b>
              <p>
                Open an immutable report and create a sanitized public
                projection.
              </p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export function ConnectedShowcaseEditorPage({
  go,
  reportId,
}: {
  go: (view: View) => void;
  reportId: string | null;
}) {
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const [slug, setSlug] = useState("new-public-record");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!reportId) return;
    setSaving(true);
    setError("");
    try {
      await api(
        "showcase",
        {
          method: "POST",
          body: JSON.stringify({
            reportId,
            slug,
            content: { title, summary, tags: [] },
          }),
        },
        true,
      );
      go("showcase-manager");
    } catch (requestError) {
      setError(apiMessage(requestError));
    } finally {
      setSaving(false);
    }
  }
  if (!reportId)
    return (
      <div className="app-page showcase-editor-page">
        <PageHeader
          eyebrow="SHOWCASE"
          title="Choose a report first."
          description="A public entry can only derive from an immutable private report."
          actions={<Button onClick={() => go("docket")}>Open docket</Button>}
        />
      </div>
    );
  return (
    <div className="app-page showcase-editor-page">
      <PageHeader
        eyebrow="SHOWCASE / PUBLIC PROJECTION"
        title="Create a sanitized record."
        description="Private notes, respondent data, and restricted evidence are excluded by design."
      />
      <form className="showcase-form" onSubmit={submit}>
        <div className="showcase-fields">
        <span className="figure-label">01 / PUBLIC CONTENT</span>
        <label>
          Public title
          <input
            required
            minLength={3}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label>
          Public summary
          <textarea
            required
            minLength={10}
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
            rows={4}
          />
        </label>
        <label>
          Public slug
          <input
            required
            pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
            value={slug}
            onChange={(event) => setSlug(event.target.value)}
          />
        </label>
        </div>
        <aside className="publication-boundary">
          <span className="figure-label">02 / PUBLICATION BOUNDARY</span>
          <h2>Private until reviewed.</h2>
          <p>Submitting creates an entry for moderation. Only the approved public projection can be published.</p>
          <RecordDetail label="Source report">{reportId.slice(0, 8).toUpperCase()}</RecordDetail>
          <p>Keep private notes, respondent data, and restricted evidence out of the public title and summary.</p>
        </aside>
        {error && (
          <p className="auth-error" role="alert">
            {error}
          </p>
        )}
        <div className="form-actions">
          <Button tone="secondary" onClick={() => go("showcase-manager")}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? "Submitting" : "Submit for moderation"}{" "}
            <ArrowRight size={15} />
          </Button>
        </div>
      </form>
    </div>
  );
}

export function ConnectedUsagePage({ go }: { go: (view: View) => void }) {
  const [usage, setUsage] = useState<Usage | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void api<Usage>("usage")
      .then((data) => {
        if (active) setUsage(data);
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      });
    return () => {
      active = false;
    };
  }, []);
  const entitlement = usage?.entitlement;
  return (
    <div className="app-page usage-page">
      <PageHeader
        eyebrow="USAGE / QUOTA LEDGER"
        title="A simple research ledger."
        description="Reservations settle only when an immutable report is published, and failed or cancelled runs are released."
        actions={
          <Button tone="secondary" onClick={() => go("billing")}>
            Manage plan <ArrowRight size={14} />
          </Button>
        }
      />
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      {entitlement && (
        <section className="usage-ledger">
          <div className="usage-primary">
            <span>REPORT ALLOWANCE</span>
            <b>{entitlement.allowance}</b>
            <small>{entitlement.planCode.toUpperCase()} PLAN</small>
          </div>
          <div>
            <span>CONSUMED</span>
            <b>{entitlement.consumed}</b>
          </div>
          <div>
            <span>RESERVED</span>
            <b>{entitlement.reserved}</b>
          </div>
          <div className="remaining">
            <span>REMAINING</span>
            <b>{entitlement.remaining}</b>
          </div>
        </section>
      )}
      <section className="usage-history">
        <header>
          <div>
            <span>USAGE HISTORY</span>
            <p>Every entry is tied to a durable run.</p>
          </div>
        </header>
        {!usage && !error && <p className="record-loading" role="status">Loading usage history…</p>}
        {usage && !usage.entries.length && <div className="empty-state"><div><b>No usage entries yet.</b><p>Reservations, consumption, and releases will appear here after a research run.</p></div></div>}
        {usage?.entries.map((entry) => (
          <div className="usage-history-row" key={entry.id}>
            <div className="record-title"><small>{displayDate(entry.createdAt)}</small><b>{entry.reason}</b></div>
            <RecordDetail label="Run">{entry.runId?.slice(0, 8).toUpperCase() ?? "Not attached"}</RecordDetail>
            <RecordDetail label="Units">{entry.amount}</RecordDetail>
            <Mark tone={entry.action === "consume" ? "support" : "quiet"}>{entry.action.toUpperCase()}</Mark>
          </div>
        ))}
      </section>
    </div>
  );
}

export function ConnectedBillingPage({ go }: { go: (view: View) => void }) {
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let active = true;
    void api<Entitlement>("billing/entitlement")
      .then((data) => {
        if (active) setEntitlement(data);
      })
      .catch((requestError: unknown) => {
        if (active) setError(apiMessage(requestError));
      });
    return () => {
      active = false;
    };
  }, []);
  async function checkout(planCode: "pro" | "ultra") {
    setLoading(true);
    setError("");
    try {
      const session = await api<{ checkoutUrl: string }>(
        "billing/checkout",
        { method: "POST", body: JSON.stringify({ planCode }) },
        true,
      );
      // Defense in depth: the API already restricts this to a Paddle host.
      const target = new URL(session.checkoutUrl, window.location.origin);
      if (target.protocol !== "https:" || !target.hostname.endsWith(".paddle.com")) {
        setError("Checkout returned an unexpected destination. Try again shortly.");
        setLoading(false);
        return;
      }
      window.location.assign(target.toString());
    } catch (requestError) {
      setError(apiMessage(requestError));
      setLoading(false);
    }
  }
  return (
    <div className="app-page billing-page">
      <PageHeader
        eyebrow="BILLING / SUBSCRIPTION"
        title="Your Auditova plan."
        description="Subscription entitlements are separate from validation-payment evidence flows."
      />
      {error && (
        <p className="auth-error" role="alert">
          {error}
        </p>
      )}
      <section className="billing-current">
        <div>
          <span>CURRENT PLAN</span>
          <h2>{entitlement?.planCode.toUpperCase() ?? "..."}</h2>
          <p>
            {entitlement
              ? `${entitlement.remaining} fresh reports remain in the current period.`
              : "Loading verified entitlement..."}
          </p>
        </div>
        <div className="billing-actions">
          <Button
            onClick={() => void checkout("pro")}
            disabled={loading || entitlement?.planCode === "pro"}
          >
            Choose Pro
          </Button>
          <Button
            tone="secondary"
            onClick={() => void checkout("ultra")}
            disabled={loading || entitlement?.planCode === "ultra"}
          >
            Choose Ultra
          </Button>
        </div>
      </section>
      <Button tone="quiet" onClick={() => go("usage")}>
        View usage ledger <ArrowRight size={14} />
      </Button>
    </div>
  );
}

function SettingsSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-section">
      <header>
        <h2>{title}</h2>
        <p>{description}</p>
      </header>
      <div className="settings-section-content">{children}</div>
    </section>
  );
}
