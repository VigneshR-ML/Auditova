import { ChevronDown, Cpu, TriangleAlert } from 'lucide-react';
import type { EvidenceRow, ReportRecord, ReportPayload, RunRecord } from '@/lib/types';
import { verdictCopy } from '@/lib/courtroom/scoring';
import { VERDICT_UI, VerdictBadge } from '@/components/VerdictBadge';
import { CitesNote, ReportExhibits } from './ReportExhibits';
import { ReportDebate, ReportRuling } from './ReportDebate';
import { ReportCitationAudit, ReportMethod, ReportSources } from './ReportAudit';
import { CitationList, GroundedChip } from './Citations';
import { SectionHeading, fmtDate } from './Section';

const NAV = [
  ['summary', 'Summary'],
  ['scorecard', 'Scorecard'],
  ['exhibits', 'Exhibits'],
  ['debate', 'Debate'],
  ['ruling', 'Ruling'],
  ['citation-audit', 'Citation audit'],
  ['evidence', 'Evidence'],
  ['method', 'Method'],
] as const;

export function ReportView({
  report,
  evidence,
  run,
  mode,
  actions,
  banner,
}: {
  report: ReportRecord;
  evidence: EvidenceRow[];
  run: RunRecord;
  mode: 'owner' | 'public';
  actions?: React.ReactNode;
  banner?: React.ReactNode;
}) {
  const payload: ReportPayload = report.report;
  const verdict = report.verdict;
  const ui = VERDICT_UI[verdict];
  const copy = verdictCopy(verdict);
  const dims = payload.scoring.dimensions;
  const capped = dims.filter((d) => d.cap_applied);
  const dateStr = fmtDate(run.completed_at || report.created_at || payload.generated_at);
  const groundingPct = `${Math.round((report.grounding_rate ?? 0) * 100)}%`;

  return (
    <article className="space-y-6">
      {banner}

      {/* ── Masthead ─────────────────────────────────────────────────────── */}
      <header className="relative overflow-hidden rounded-[5px] bg-court text-parchment shadow-lift">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.22]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 88% -5%, #d3b06a 0, transparent 40%), radial-gradient(circle at -5% 110%, #8a1c1c 0, transparent 46%)',
          }}
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.07]"
          style={{ backgroundImage: 'repeating-linear-gradient(0deg, #f3eee4 0 1px, transparent 1px 28px)' }}
        />
        <div className="relative px-5 py-8 sm:px-10 sm:py-12">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="docket text-brass-light">Docket {run.id.slice(0, 8)} · Hearing v{run.version}</span>
            <span aria-hidden className="hidden h-1 w-1 rounded-full bg-parchment/40 sm:block" />
            <span className="docket text-parchment/55">{dateStr}</span>
            <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-parchment/20 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.1em] text-parchment/80">
              <Cpu className="h-3 w-3" aria-hidden />
              <span className="max-w-[220px] truncate sm:max-w-none">{payload.engine.label}</span>
            </span>
          </div>

          <p className="docket mt-8 text-parchment/50">In the matter of</p>
          <h1 className="mt-2 max-w-4xl font-display text-[2rem] font-semibold leading-[1.04] text-parchment sm:text-[2.75rem] lg:text-[3.2rem]">
            {payload.case.title}
          </h1>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-parchment/70 sm:text-base">
            {payload.case.one_liner}
          </p>

          <div className="mt-8 flex flex-col gap-6 border-t border-parchment/15 pt-7 lg:flex-row lg:items-end lg:justify-between">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-4">
              <VerdictBadge verdict={verdict} variant="stamp" size="lg" />
              <div>
                <div className="flex items-baseline gap-1.5">
                  <span className="font-display text-[2.6rem] font-semibold leading-none text-parchment sm:text-5xl">
                    {report.score.toFixed(1)}
                  </span>
                  <span className="text-sm text-parchment/50">/ 100</span>
                </div>
                <p className="docket mt-2 text-parchment/55">Evidence-capped score · {ui.range}</p>
              </div>
            </div>
            <div className="max-w-md lg:text-right">
              <p className="font-display text-lg leading-snug text-parchment">{copy.blurb}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-parchment/60">{copy.action}</p>
            </div>
          </div>

          <dl className="mt-7 grid grid-cols-2 gap-x-6 gap-y-3 border-t border-parchment/15 pt-6 text-[13px] text-parchment/65 sm:grid-cols-4">
            <div>
              <dt className="docket text-parchment/40">Confidence</dt>
              <dd className="mt-1 font-medium capitalize text-parchment">{report.confidence}</dd>
            </div>
            <div>
              <dt className="docket text-parchment/40">Raw score</dt>
              <dd className="mt-1 font-medium text-parchment">{report.raw_score.toFixed(1)}</dd>
            </div>
            <div>
              <dt className="docket text-parchment/40">Capped dimensions</dt>
              <dd className="mt-1 font-medium text-parchment">
                {capped.length} of {dims.length}
              </dd>
            </div>
            <div>
              <dt className="docket text-parchment/40">Grounding</dt>
              <dd className="mt-1 font-medium text-parchment">{groundingPct}</dd>
            </div>
          </dl>
        </div>
      </header>

      {actions && <div className="no-print">{actions}</div>}

      {/* ── Section nav ──────────────────────────────────────────────────── */}
      <nav
        aria-label="Report sections"
        className="no-print -mx-1 overflow-x-auto rounded-[4px] border border-rule bg-parchment-light/80 px-2 py-1.5"
      >
        <ul className="flex items-center gap-0.5 whitespace-nowrap">
          {NAV.map(([id, label]) => (
            <li key={id}>
              <a
                href={`#${id}`}
                className="inline-block rounded-[3px] px-3 py-1.5 text-[13px] font-medium text-ink-soft transition-colors hover:bg-ink/[0.06] hover:text-oxblood"
              >
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {/* ── Summary ──────────────────────────────────────────────────────── */}
      <section id="summary" className="scroll-mt-24">
        <SectionHeading eyebrow="The court's opinion" title="Executive summary" />
        <div className="grid gap-6 lg:grid-cols-[1.55fr_1fr]">
          <div className="card p-5 sm:p-7">
            <p className="text-[16px] leading-[1.75] text-ink-soft sm:text-[17px]">{payload.executive_summary}</p>
            <div className="mt-7 grid gap-6 border-t border-rule pt-6 sm:grid-cols-2">
              <div>
                <p className="docket text-forest">Strongest signals</p>
                <ul className="mt-3 space-y-2">
                  {payload.strengths.map((s, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm leading-snug text-ink-soft">
                      <span className="mono mt-0.5 shrink-0 text-[11px] font-semibold text-forest">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      {s}
                    </li>
                  ))}
                </ul>
              </div>
              <div>
                <p className="docket text-oxblood">Weakest signals &amp; risks</p>
                <ul className="mt-3 space-y-2">
                  {payload.risks.map((r, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm leading-snug text-ink-soft">
                      <span className="mono mt-0.5 shrink-0 text-[11px] font-semibold text-oxblood">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      {r}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>

          <aside className="card p-5 sm:p-6">
            <p className="docket text-brass-dark">The filing on record</p>
            <dl className="mt-4 space-y-3.5 text-sm">
              <div>
                <dt className="docket-sm text-ink-muted">Customer</dt>
                <dd className="mt-0.5 leading-snug text-ink-soft">{payload.intake.customer}</dd>
              </div>
              <div>
                <dt className="docket-sm text-ink-muted">Offer</dt>
                <dd className="mt-0.5 leading-snug text-ink-soft">{payload.intake.offer}</dd>
              </div>
              <div>
                <dt className="docket-sm text-ink-muted">Wedge</dt>
                <dd className="mt-0.5 leading-snug text-ink-soft">{payload.intake.wedge}</dd>
              </div>
              <div>
                <dt className="docket-sm text-ink-muted">Business model</dt>
                <dd className="mt-0.5 leading-snug text-ink-soft">{payload.intake.business_model}</dd>
              </div>
              <div>
                <dt className="docket-sm text-ink-muted">Riskiest assumption</dt>
                <dd className="mt-0.5 leading-snug text-ink-soft">{payload.intake.riskiest_assumption}</dd>
              </div>
            </dl>
            {payload.intake.hypotheses.length > 0 && (
              <div className="mt-5 border-t border-rule pt-4">
                <p className="docket-sm text-ink-muted">Hypotheses on trial</p>
                <ul className="mt-2 list-disc space-y-1.5 pl-4 text-[13px] leading-snug text-ink-soft">
                  {payload.intake.hypotheses.map((h, i) => (
                    <li key={i}>{h}</li>
                  ))}
                </ul>
              </div>
            )}
          </aside>
        </div>
      </section>

      {/* ── Scorecard ────────────────────────────────────────────────────── */}
      <section id="scorecard" className="scroll-mt-24">
        <SectionHeading
          eyebrow="Fourteen weighted dimensions"
          title="The scorecard"
          intro="Each dimension is scored 0–100, weighted, and averaged into the final score. Open a row to read the rationale and the exact quotes behind it. A dimension with no verified external citation is capped at 30/100 — the struck-through number is what it would have scored without the guard."
        />
        <ol className="space-y-2">
          {dims.map((d, idx) => {
            const cappedRow = d.cap_applied;
            const width = Math.max(2, Math.min(100, d.score));
            return (
              <li key={d.key}>
                <details className="group card-flat overflow-hidden">
                  <summary className="flex cursor-pointer flex-col gap-3 px-4 py-4 transition-colors hover:bg-ink/[0.025] sm:flex-row sm:items-center sm:gap-5">
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="mono hidden w-6 shrink-0 text-[11px] text-ink-muted sm:block">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <p className="font-semibold leading-snug text-ink">{d.name}</p>
                        <p className="docket-sm mt-1 text-ink-muted">
                          Weight {d.weight}% · {d.band}
                          {cappedRow ? ' · capped at 30' : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 sm:w-[46%] sm:shrink-0">
                      <div className="bar-track flex-1">
                        <div
                          className={`h-full rounded-full ${cappedRow ? 'bg-oxblood/70' : 'bg-brass'}`}
                          style={{ width: `${width}%` }}
                        />
                      </div>
                      <div className="w-24 shrink-0 text-right">
                        <span className="font-display text-2xl font-semibold leading-none text-ink">
                          {Math.round(d.score)}
                        </span>
                        {cappedRow && (
                          <span className="ml-1.5 text-xs text-ink-muted line-through" title="Raw score before the evidence cap">
                            {Math.round(d.raw_score)}
                          </span>
                        )}
                      </div>
                      <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" aria-hidden />
                    </div>
                  </summary>
                  <div className="border-t border-rule bg-parchment/50 px-4 py-4 sm:px-5">
                    <p className="text-[13px] leading-relaxed text-ink-muted">{d.description}</p>
                    <p className="mt-2.5 text-[15px] leading-relaxed text-ink-soft">{d.rationale}</p>
                    {cappedRow && (
                      <div className="mt-3 flex items-start gap-2.5 rounded-[3px] border border-oxblood/25 bg-oxblood/[0.05] p-3 text-[13px] leading-relaxed text-ink-soft">
                        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-oxblood" aria-hidden />
                        <span>
                          <strong className="text-oxblood">Capped at 30/100.</strong> The raw score was{' '}
                          {Math.round(d.raw_score)}, but no verified external source supported it, so the
                          citation-faithfulness guard reduced it to {Math.round(d.score)}.{' '}
                          {d.cap_reason ? d.cap_reason : ''}
                        </span>
                      </div>
                    )}
                    <div className="mt-3.5 flex flex-wrap items-center gap-2">
                      <GroundedChip grounded={d.grounded} />
                      <span className="pill capitalize">Confidence: {d.confidence}</span>
                      <span className="pill">
                        {d.citations.length} citation{d.citations.length === 1 ? '' : 's'}
                      </span>
                    </div>
                    <CitationList
                      citations={d.citations}
                      evidence={evidence}
                      emptyLabel={
                        cappedRow
                          ? 'No verified source was found for this dimension — so the score was capped at 30.'
                          : 'No external citation supported this dimension.'
                      }
                    />
                  </div>
                </details>
              </li>
            );
          })}
        </ol>
        <CitesNote />
      </section>

      <ReportExhibits report={payload} evidence={evidence} />
      <ReportDebate report={payload} evidence={evidence} />
      <ReportRuling report={payload} evidence={evidence} />
      <ReportCitationAudit report={payload} />
      <ReportSources report={payload} />
      <ReportMethod report={payload} run={run} mode={mode} />
    </article>
  );
}
