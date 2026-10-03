"use client";

import {
  Activity,
  ArrowUpRight,
  BarChart3,
  BookOpenText,
  Check,
  ChevronRight,
  CircleDotDashed,
  Clock3,
  Database,
  ExternalLink,
  FileSearch,
  Gavel,
  HelpCircle,
  Home,
  Lightbulb,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  Users,
} from "lucide-react";
import { FormEvent, startTransition, useDeferredValue, useRef, useState } from "react";
import type { RankedPain, Report } from "../types";

type Filter = "all" | "strong" | "evidence";

const scoreLabels: Record<string, string> = {
  pain_intensity: "Pain intensity",
  frequency: "Frequency",
  wtp: "Willingness to pay",
  low_competition: "Market opening",
  feasibility: "Feasibility",
  evergreen: "Durability",
  evidence_quality: "Evidence quality",
};

function cleanTitle(title: string) {
  return title.replace(/\s*\[[^\]]+\]\s*$/, "").trim();
}

function compactNumber(value: number) {
  return new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function reportIsDemo(report: Report | null) {
  if (!report) return false;
  if (report.stats.data_mode) return report.stats.data_mode === "demo";
  return report.top5.some((item) => item.pain.evidence_urls.some((url) => url.includes("/mock/")));
}

function opportunityState(item: RankedPain) {
  const evidence = item.score_breakdown.evidence_quality ?? 0;
  if (evidence < 4) return { label: "Needs evidence", tone: "caution" };
  if (item.final_score >= 7.5) return { label: "Strong case", tone: "positive" };
  return { label: "Promising", tone: "neutral" };
}

function uniqueEvidenceCount(report: Report | null) {
  if (!report) return 0;
  const urls = report.top5.flatMap((item) => [
    ...item.pain.evidence_urls,
    ...(item.evidence?.facts.map((fact) => fact.url) ?? []),
  ]);
  return new Set(
    urls.filter((url) => url && !url.includes("example.com") && !url.includes("/mock/")),
  ).size;
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="metric">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}

function SignalBar({ label, value }: { label: string; value: number }) {
  const safeValue = Math.max(0, Math.min(10, value));
  return (
    <div className="signal-row">
      <div className="signal-label">
        <span>{label}</span>
        <b>{safeValue.toFixed(1)}</b>
      </div>
      <div className="signal-track" aria-label={`${label}: ${safeValue.toFixed(1)} out of 10`}>
        <i style={{ width: `${safeValue * 10}%` }} />
      </div>
    </div>
  );
}

function OpportunityCard({
  item,
  active,
  onSelect,
}: {
  item: RankedPain;
  active: boolean;
  onSelect: () => void;
}) {
  const state = opportunityState(item);
  const gateConfidence = Math.round((item.jev?.confidence ?? 0) * 100);
  return (
    <button
      type="button"
      className={`opportunity-card ${active ? "active" : ""}`}
      onClick={onSelect}
      aria-pressed={active}
    >
      <div className="rank-rail">
        <span>CASE</span>
        <strong>{String(item.rank).padStart(2, "0")}</strong>
      </div>
      <div className="card-body">
        <div className="card-kicker">
          <span className={`status-chip ${state.tone}`}>
            <i /> {state.label}
          </span>
          <span>r/{item.pain.subreddit || "market"}</span>
        </div>
        <h3>{cleanTitle(item.pain.title)}</h3>
        <p>{item.pain.description.split(" | top comment:")[0]}</p>
        <div className="card-tags">
          <span>{item.pain.willingness_to_pay_signal} WTP</span>
          <span>{item.pain.post_count} source posts</span>
          <span>{gateConfidence}% gate confidence</span>
        </div>
        <div className="card-footer">
          <div className="card-stat">
            <Users size={15} />
            <span>{compactNumber(item.pain.num_comments)} comments</span>
          </div>
          <div className="card-stat">
            <Activity size={15} />
            <span>{item.pain.velocity_per_week.toFixed(1)}/wk velocity</span>
          </div>
          <span className="view-case">
            Open brief <ChevronRight size={16} />
          </span>
        </div>
      </div>
      <div className="score-block">
        <strong>{item.final_score.toFixed(1)}</strong>
        <span>OUT OF 10</span>
      </div>
    </button>
  );
}

function ResearchBrief({ item }: { item: RankedPain }) {
  const sources = Array.from(
    new Map(
      (item.evidence?.facts ?? [])
        .filter((fact) => fact.url && !fact.url.includes("example.com"))
        .map((fact) => [fact.url, fact]),
    ).values(),
  ).slice(0, 4);

  return (
    <aside className="research-brief" aria-label="Selected opportunity brief">
      <div className="brief-header">
        <div>
          <span className="eyebrow">Research brief</span>
          <h2>Case {String(item.rank).padStart(2, "0")}</h2>
        </div>
        <div className="brief-score">
          <strong>{item.final_score.toFixed(1)}</strong>
          <span>opportunity score</span>
        </div>
      </div>

      <div className="brief-section brief-thesis">
        <span className="section-label"><Target size={15} /> The thesis</span>
        <h3>{cleanTitle(item.pain.title)}</h3>
        <p>{item.why_now || "Timing still needs to be established with current market evidence."}</p>
      </div>

      <div className="brief-grid">
        <div>
          <span>Ideal customer</span>
          <p>{item.icp || "Not yet defined"}</p>
        </div>
        <div>
          <span>Fastest test</span>
          <p>{item.mvp_idea || "Interview five affected operators"}</p>
        </div>
      </div>

      <div className="brief-section">
        <div className="section-heading">
          <span className="section-label"><BarChart3 size={15} /> Signal profile</span>
          <span>0-10</span>
        </div>
        <div className="signals">
          {Object.entries(item.score_breakdown).map(([key, value]) => (
            <SignalBar key={key} label={scoreLabels[key] ?? key} value={value} />
          ))}
        </div>
      </div>

      <div className="brief-section">
        <span className="section-label"><Gavel size={15} /> Court opinion</span>
        <div className="opinion positive-opinion">
          <span><Check size={14} /> Case for</span>
          <p>{item.prosecutor?.claim || "No supporting argument was generated."}</p>
        </div>
        <div className="opinion caution-opinion">
          <span><ShieldCheck size={14} /> Risk case</span>
          <p>{item.defense?.claim || "No counterargument was generated."}</p>
        </div>
      </div>

      <div className="brief-section">
        <div className="section-heading">
          <span className="section-label"><BookOpenText size={15} /> Evidence desk</span>
          <span>{sources.length} verified links</span>
        </div>
        {sources.length ? (
          <div className="source-list">
            {sources.map((source) => (
              <a key={source.url} href={source.url} target="_blank" rel="noreferrer">
                <span>{source.claim || source.title || new URL(source.url).hostname}</span>
                <ExternalLink size={14} />
              </a>
            ))}
          </div>
        ) : (
          <div className="evidence-empty">
            <CircleDotDashed size={19} />
            <p>No independent links verified yet. Treat this case as a research lead, not a market fact.</p>
          </div>
        )}
      </div>
    </aside>
  );
}

export function OpportunityDesk({ initialReport }: { initialReport: Report | null }) {
  const [report, setReport] = useState(initialReport);
  const [selectedId, setSelectedId] = useState(initialReport?.top5[0]?.pain.pain_id ?? "");
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");
  const [niche, setNiche] = useState(initialReport?.niche ?? "");
  const [isRunning, setIsRunning] = useState(false);
  const [runPhase, setRunPhase] = useState("");
  const [error, setError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const deferredSearch = useDeferredValue(search);

  const isDemo = reportIsDemo(report);
  const sourceMode = report?.stats.data_mode ?? (isDemo ? "demo" : "live");
  const items = (report?.top5 ?? []).filter((item) => {
    const textMatch = `${item.pain.title} ${item.pain.description} ${item.icp}`
      .toLowerCase()
      .includes(deferredSearch.toLowerCase());
    if (!textMatch) return false;
    if (filter === "strong") return item.final_score >= 7.5;
    if (filter === "evidence") return (item.score_breakdown.evidence_quality ?? 0) < 4;
    return true;
  });
  const selected =
    report?.top5.find((item) => item.pain.pain_id === selectedId) ?? items[0] ?? null;
  const bestScore = report?.top5[0]?.final_score ?? 0;
  const averageConfidence = report?.top5.length
    ? Math.round(
        (report.top5.reduce((sum, item) => sum + (item.jev?.confidence ?? 0), 0) /
          report.top5.length) *
          100,
      )
    : 0;

  function installReport(nextReport: Report) {
    startTransition(() => {
      setReport(nextReport);
      setSelectedId(nextReport.top5[0]?.pain.pain_id ?? "");
      setFilter("all");
      setSearch("");
    });
  }

  async function handleRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmedNiche = niche.trim();
    if (trimmedNiche.length < 3 || isRunning) return;

    setIsRunning(true);
    setError("");
    setRunPhase("Opening the source desk");
    try {
      const response = await fetch("/api/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ niche: trimmedNiche }),
      });
      const run = await response.json();
      if (!response.ok) throw new Error(run.detail || run.error || "Could not start run");
      if (Array.isArray(run.top5)) {
        installReport(run as Report);
        return;
      }
      if (!run.run_id) throw new Error("The API did not return a run ID");

      for (let attempt = 0; attempt < 240; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        if (attempt === 2) setRunPhase("Mining recurring complaints");
        if (attempt === 8) setRunPhase("Testing willingness to pay");
        if (attempt === 18) setRunPhase("Building the market case");
        const statusResponse = await fetch(`/api/runs/${run.run_id}`, { cache: "no-store" });
        const status = await statusResponse.json();
        if (!statusResponse.ok) {
          throw new Error(
            statusResponse.status === 404
              ? "The research run was not found. Restart the API and start a new run."
              : status.detail || status.error || "Could not read research status",
          );
        }
        if (status.status === "failed") throw new Error(status.error || "Research run failed");
        if (status.status === "completed" && status.report) {
          installReport(status.report as Report);
          return;
        }
      }
      throw new Error("The run is taking longer than expected. Check the API logs.");
    } catch (runError) {
      setError(runError instanceof Error ? runError.message : "Research run failed");
    } finally {
      setIsRunning(false);
      setRunPhase("");
    }
  }

  function focusResearch() {
    document.getElementById("research")?.scrollIntoView({ behavior: "smooth", block: "center" });
    window.setTimeout(() => inputRef.current?.focus(), 450);
  }

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark"><Gavel size={20} strokeWidth={2.4} /></div>
          <div><strong>Auditova</strong><span>Opportunity intelligence</span></div>
        </div>
        <nav aria-label="Primary navigation">
          <span className="nav-label">Workspace</span>
          <a className="active" href="#overview"><Home size={18} /> Overview</a>
          <a href="#opportunities"><Target size={18} /> Opportunities</a>
          <a href="#research"><FileSearch size={18} /> New research</a>
          <span className="nav-label">Library</span>
          <a href="#evidence"><Database size={18} /> Evidence desk</a>
          <a href="#method"><BookOpenText size={18} /> Method</a>
        </nav>
        <div className="sidebar-foot">
          <div className="system-state"><i /><span><strong>Research engine</strong>API connection monitored</span></div>
          <button type="button" title="Auditova ranks evidence, not ideas"><HelpCircle size={17} /> How scoring works</button>
        </div>
      </aside>

      <main>
        <header className="topbar">
          <div className="mobile-brand"><Gavel size={18} /><strong>Auditova</strong></div>
          <div className="breadcrumbs"><span>Workspace</span><ChevronRight size={14} /><strong>Opportunity desk</strong></div>
          <div className="topbar-actions">
            <span className={`mode-badge ${sourceMode}`}><i />{sourceMode === "demo" ? "Demo evidence" : sourceMode === "keyless" ? "Public Reddit RSS" : "Live evidence"}</span>
            <button className="new-run-button" type="button" onClick={focusResearch}><Sparkles size={16} /> New research</button>
          </div>
        </header>

        <div className="content">
          <section className="hero" id="overview">
            <div className="hero-copy">
              <span className="eyebrow">Market signal, under oath</span>
              <h1>Find the pain<br />worth building for.</h1>
              <p>Mine real complaints, test commercial value, and leave with a ranked opportunity brief instead of a folder of anecdotes.</p>
            </div>
            <div className="run-meta">
              <span>Current docket</span>
              <strong>{report?.run_id ? `#${report.run_id.toUpperCase()}` : "No run yet"}</strong>
              <small>{report ? new Date(report.created_at).toISOString().slice(0, 10) : "Start your first research run"}</small>
            </div>
          </section>

          <section className="research-box" id="research">
            <div className="research-heading"><span><Search size={18} /></span><div><strong>What market do you want to investigate?</strong><small>Be specific about the user and workflow for stronger evidence.</small></div></div>
            <form onSubmit={handleRun}>
              <input
                ref={inputRef}
                value={niche}
                onChange={(event) => setNiche(event.target.value)}
                placeholder="e.g. invoicing pain for independent construction contractors"
                minLength={3}
                maxLength={160}
                aria-label="Market or niche to research"
                disabled={isRunning}
              />
              <button type="submit" disabled={isRunning || niche.trim().length < 3}>
                {isRunning ? <Clock3 className="spin" size={17} /> : <ArrowUpRight size={17} />}
                {isRunning ? "Researching" : "Build the case"}
              </button>
            </form>
            {isRunning && <div className="run-progress" role="status"><i /><span>{runPhase}</span><small>This can take several minutes with live sources.</small></div>}
            {error && <p className="run-error" role="alert">{error}</p>}
          </section>

          {isDemo && report && (
            <div className="demo-notice">
              <Database size={18} />
              <p><strong>This docket uses demonstration data.</strong> Scores are useful for testing the workflow, not for making a market decision. Connect paid Reddit API credentials and run the niche again for live evidence.</p>
            </div>
          )}
          {sourceMode === "keyless" && report && (
            <div className="demo-notice keyless-notice">
              <Database size={18} />
              <p><strong>No API keys were used.</strong> This docket comes from Reddit&apos;s public RSS feeds. Post text and source links are real, but Reddit does not expose vote and comment totals in RSS, and may temporarily rate-limit requests.</p>
            </div>
          )}

          <section className="metrics" aria-label="Research summary">
            <Metric label="Leading score" value={bestScore ? bestScore.toFixed(1) : "—"} note="Evidence-weighted / 10" />
            <Metric label="Posts reviewed" value={compactNumber(report?.stats.total_posts ?? 0)} note="Unique source material mined" />
            <Metric label="Verified sources" value={String(uniqueEvidenceCount(report))} note="Unique, non-demo links" />
            <Metric label="Gate confidence" value={averageConfidence ? `${averageConfidence}%` : "—"} note="Average across finalists" />
          </section>

          <section className="opportunity-section" id="opportunities">
            <div className="section-title">
              <div><span className="eyebrow">The docket</span><h2>Top 10 pain points</h2><p>{report ? `Diverse, evidence-ranked cases for ${report.niche}` : "Run a market to build your first opportunity docket."}</p></div>
              <div className="result-count"><strong>{report?.top5.length ?? 0}</strong><span>finalists</span></div>
            </div>

            {report ? (
              <>
                <div className="filterbar">
                  <div className="filter-pills" aria-label="Opportunity filters">
                    {(["all", "strong", "evidence"] as Filter[]).map((value) => (
                      <button key={value} type="button" className={filter === value ? "active" : ""} onClick={() => setFilter(value)}>
                        {value === "all" ? "All cases" : value === "strong" ? "Strong signal" : "Needs evidence"}
                      </button>
                    ))}
                  </div>
                  <label className="list-search"><Search size={16} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search cases" aria-label="Search opportunities" /></label>
                </div>

                <div className="desk-grid">
                  <div className="case-list">
                    {items.length ? items.map((item) => (
                      <OpportunityCard key={item.pain.pain_id} item={item} active={selected?.pain.pain_id === item.pain.pain_id} onSelect={() => setSelectedId(item.pain.pain_id)} />
                    )) : <div className="no-results"><Search size={22} /><strong>No cases match this view</strong><p>Try a broader search or switch filters.</p></div>}
                  </div>
                  {selected && <ResearchBrief item={selected} />}
                </div>
              </>
            ) : (
              <div className="empty-docket">
                <div><Lightbulb size={28} /></div>
                <span className="eyebrow">Blank docket</span>
                <h3>Your next product should start with evidence.</h3>
                <p>Enter a narrow market above. Auditova will mine repeated complaints, challenge the commercial case, and rank the strongest opportunities.</p>
                <button type="button" onClick={focusResearch}>Start research <ArrowUpRight size={16} /></button>
              </div>
            )}
          </section>

          <footer id="method">
            <div><Gavel size={18} /><strong>Auditova</strong><span>Evidence over enthusiasm.</span></div>
            <p>Scores combine pain intensity, frequency, willingness to pay, market opening, feasibility, durability, and verified evidence quality.</p>
          </footer>
        </div>
      </main>
    </div>
  );
}
