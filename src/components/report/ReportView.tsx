import type { EvidenceRow, ReportRecord, ReportPayload, RunRecord } from '@/lib/types';
import { verdictCopy } from '@/lib/courtroom/scoring';
import { VERDICT_UI, VerdictBadge } from '@/components/VerdictBadge';
import { ReportExhibits, ReportEvidenceDossier } from './ReportExhibits';
import { ReportDebate, ReportRuling } from './ReportDebate';
import { ReportCitationAudit, ReportMethod, ReportRetrievalAudit, ReportSources } from './ReportAudit';
import { CitationList, CitesNote, GroundedChip } from './Citations';
import { DocumentSection, Mark, ScoreRule, fmtDate } from './Section';

const pad2 = (n: number) => String(n).padStart(2, '0');

const SCORE_TONE: Record<string, 'ink' | 'support' | 'warning'> = {
  BUILD: 'support',
  PIVOT: 'warning',
  KILL: 'ink',
};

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
  const groundedExhibits = (payload.exhibits ?? []).filter((e) => e.grounded).length;
  const exhibitsTotal = (payload.exhibits ?? []).length;
  const retrieval = payload.retrieval_audit ?? null;
  const brief = retrieval?.brief ?? payload.case.validated_brief ?? null;
  const intake = payload.intake;

  return (
    <article className="app-page report-page">
      <header className="report-header">
        <div>
          <span>IMMUTABLE REPORT / V{run.version}</span>
          <h1>{payload.case.title}</h1>
          <p>
            SEALED {dateStr.toUpperCase()} · CITATION AUDIT{' '}
            {Math.round((payload.citation_audit.citation_accuracy ?? 0) * 100)}% · {payload.engine.label.toUpperCase()}
          </p>
        </div>
        {actions ? <div className="no-print">{actions}</div> : null}
      </header>

      {banner}

      <section className="report-document">
        {/* ── Verdict panel ───────────────────────────────────────────────── */}
        <section className="report-verdict" aria-label="Sealed verdict">
          <div>
            <span>VERDICT</span>
            <VerdictBadge verdict={verdict} />
            <p>
              {copy.blurb} {copy.action}
            </p>
          </div>
          <div className="verdict-metrics">
            <ScoreRule
              label="EVIDENCE-CAPPED SCORE"
              value={report.score}
              display={`${report.score.toFixed(1)} / 100`}
              tone={SCORE_TONE[verdict] ?? 'ink'}
              description={`Raw ${report.raw_score.toFixed(1)} before the citation cap · band ${ui.range}`}
            />
            <ScoreRule
              label="GROUNDED CLAIMS"
              value={(report.grounding_rate ?? 0) * 100}
              display={groundingPct}
              tone={(report.grounding_rate ?? 0) >= 0.8 ? 'support' : 'warning'}
              description={`${payload.citation_audit.grounded_claims} of ${payload.citation_audit.total_claims} claims carry a verified citation`}
            />
          </div>
          <div className="jury-count">
            <span>VERIFIED EXHIBITS</span>
            <b>
              {groundedExhibits} / {exhibitsTotal}
            </b>
            <small>
              {capped.length} CAPPED DIMENSION{capped.length === 1 ? '' : 'S'} · CONFIDENCE{' '}
              {report.confidence.toUpperCase()}
            </small>
          </div>
          <div className="report-verdict-brief">
            <div>
              <span>CUSTOMER</span>
              <p>{intake.customer}</p>
            </div>
            <div>
              <span>OFFER</span>
              <p>{intake.offer}</p>
            </div>
            <div>
              <span>WEDGE</span>
              <p>{intake.wedge}</p>
            </div>
          </div>
        </section>

        {/* ── 01 · The court's opinion ────────────────────────────────────── */}
        <DocumentSection id="summary" figure="01" title="The court's opinion">
          <p className="report-lede">{payload.executive_summary}</p>
          <div className="opinion-columns">
            <div>
              <p className="document-subhead">Strongest signals</p>
              <ul className="falsification-list">
                {payload.strengths.map((s, i) => (
                  <li key={i}>
                    <span>SIGNAL {pad2(i + 1)}</span>
                    {s}
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="document-subhead">Weakest signals & risks</p>
              <ul className="falsification-list">
                {payload.risks.map((r, i) => (
                  <li key={i}>
                    <span>RISK {pad2(i + 1)}</span>
                    {r}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </DocumentSection>

        {/* ── 02 · The filing on record ───────────────────────────────────── */}
        <DocumentSection id="filing" figure="02" title="The filing on record">
          <div className="brief-grid-document">
            <div>
              <span>CUSTOMER</span>
              <p>{intake.customer}</p>
            </div>
            <div>
              <span>OFFER</span>
              <p>{intake.offer}</p>
            </div>
            <div>
              <span>WEDGE</span>
              <p>{intake.wedge}</p>
            </div>
            <div>
              <span>BUSINESS MODEL</span>
              <p>{intake.business_model}</p>
            </div>
            <div>
              <span>RISKIEST ASSUMPTION</span>
              <p>{intake.riskiest_assumption}</p>
            </div>
            <div>
              <span>STAGE & GEOGRAPHY</span>
              <p>
                {payload.case.stage || '—'} · {payload.case.geography || '—'}
              </p>
            </div>
          </div>
          {intake.hypotheses.length > 0 && (
            <div className="ruling-block">
              <p className="document-subhead">Hypotheses on trial</p>
              <ul className="falsification-list">
                {intake.hypotheses.map((h, i) => (
                  <li key={i}>
                    <span>HYPOTHESIS {pad2(i + 1)}</span>
                    {h}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </DocumentSection>

        {/* ── 03 · Validated idea brief ──────────────────────────────────── */}
        {brief && (
          <DocumentSection id="brief" figure="03" title="Validated idea brief">
            <p className="section-intro">
              Compiled {brief.generated_from === 'grill' ? 'from the founder grilling session' : 'from the manual case filing'}{' '}
              before any search ran. Every facet query, domain scope and relevance score in the retrieval audit below
              was derived from this brief — never from the raw pitch.
            </p>
            <div className="brief-grid-document">
              <div>
                <span>TARGET CUSTOMER / ICP</span>
                <p>{brief.icp}</p>
              </div>
              <div>
                <span>PROBLEM</span>
                <p>{brief.problem}</p>
              </div>
              <div>
                <span>CURRENT WORKAROUND</span>
                <p>{brief.current_workaround}</p>
              </div>
              <div>
                <span>SOLUTION</span>
                <p>{brief.solution}</p>
              </div>
              <div>
                <span>PRICING</span>
                <p>{brief.pricing}</p>
              </div>
              <div>
                <span>DISTRIBUTION</span>
                <p>{brief.distribution}</p>
              </div>
              <div>
                <span>COMPETITORS</span>
                <p>{brief.competitors.length ? brief.competitors.join(' · ') : '—'}</p>
              </div>
              <div>
                <span>FOUNDER ADVANTAGE</span>
                <p>{brief.founder_advantage}</p>
              </div>
              <div>
                <span>STAGE & GEOGRAPHY</span>
                <p>
                  {brief.stage || '—'} · {brief.geography || '—'}
                </p>
              </div>
              <div>
                <span>RISKIEST ASSUMPTION</span>
                <p>{brief.riskiest_assumption || '—'}</p>
              </div>
              {brief.wtp_evidence ? (
                <div>
                  <span>WTP EVIDENCE</span>
                  <p>{brief.wtp_evidence}</p>
                </div>
              ) : null}
              {brief.retention ? (
                <div>
                  <span>RETENTION</span>
                  <p>{brief.retention}</p>
                </div>
              ) : null}
              <div className="brief-wide">
                <span>KEY CLAIMS</span>
                <p>{brief.key_claims.length ? brief.key_claims.join(' · ') : '—'}</p>
              </div>
              <div className="brief-wide">
                <span>RISKS</span>
                <p>{brief.risks.length ? brief.risks.join(' · ') : '—'}</p>
              </div>
            </div>
            {brief.unresolved.length > 0 && (
              <div className="unknown-panel">
                <b aria-hidden>!</b>
                <p>
                  <strong>Unresolved during grilling:</strong> {brief.unresolved.join(' · ')}
                </p>
              </div>
            )}
          </DocumentSection>
        )}

        {/* ── 04 · The scorecard ─────────────────────────────────────────── */}
        <DocumentSection id="scorecard" figure="04" title="The scorecard">
          <p className="section-intro">
            Fourteen weighted dimensions, each scored 0–100 and averaged into the final score. Open a row to read the
            rationale and the exact quotes behind it. A dimension with no verified external citation is capped at
            30/100 — the struck-through number is what it would have scored without the guard.
          </p>
          <div className="scorecard">
            <div className="scorecard-head">
              <span>DIMENSION</span>
              <span>WEIGHT</span>
              <span>BAND</span>
              <span>SCORE</span>
              <span>EVIDENCE</span>
              <span aria-hidden />
            </div>
            {dims.map((d) => {
              const cappedRow = d.cap_applied;
              return (
                <details className="scorecard-row" key={d.key}>
                  <summary>
                    <b>{d.name}</b>
                    <span>{d.weight}%</span>
                    <span>{d.band}</span>
                    <b className="scorecard-score">
                      {Math.round(d.score)}
                      {cappedRow ? <s>{Math.round(d.raw_score)}</s> : null}
                    </b>
                    <span>
                      <GroundedChip grounded={d.grounded} />
                    </span>
                    <i className="scorecard-chev" aria-hidden />
                  </summary>
                  <div className="scorecard-body">
                    <p className="scorecard-description">{d.description}</p>
                    <p className="scorecard-rationale">{d.rationale}</p>
                    {cappedRow && (
                      <div className="unknown-panel">
                        <b aria-hidden>!</b>
                        <p>
                          <strong>Capped at 30/100.</strong> The raw score was {Math.round(d.raw_score)}, but no
                          verified external source supported it, so the citation-faithfulness guard reduced it to{' '}
                          {Math.round(d.score)}. {d.cap_reason ?? ''}
                        </p>
                      </div>
                    )}
                    <div className="evidence-provenance">
                      <Mark tone="quiet">Confidence: {d.confidence}</Mark>
                      <Mark tone="neutral">
                        {d.citations.length} citation{d.citations.length === 1 ? '' : 's'}
                      </Mark>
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
              );
            })}
          </div>
          <CitesNote />
        </DocumentSection>

        {/* ── 05 · Exhibits · 06 · Hearing · 07 · Ruling ──────────────────── */}
        <ReportExhibits report={payload} evidence={evidence} />
        <ReportDebate report={payload} evidence={evidence} />
        <ReportRuling report={payload} evidence={evidence} />

        {/* ── 08 · Retrieval audit ───────────────────────────────────────── */}
        <ReportRetrievalAudit report={payload} />

        {/* ── 09 · Citation audit ────────────────────────────────────────── */}
        <ReportCitationAudit report={payload} />

        {/* ── 10 · Evidence dossier ──────────────────────────────────────── */}
        <ReportEvidenceDossier report={payload} evidence={evidence} />

        {/* ── 11 · Sources · 12 · Method ─────────────────────────────────── */}
        <ReportSources report={payload} />
        <ReportMethod report={payload} run={run} mode={mode} />
      </section>
    </article>
  );
}
