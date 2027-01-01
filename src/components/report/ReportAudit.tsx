import { ShieldCheck } from 'lucide-react';
import type { ReportPayload, RunRecord, SourceStatus } from '@/lib/types';
import { DocumentSection, Mark, fmtDateTime } from './Section';

const pad2 = (n: number) => String(n).padStart(2, '0');

// ── Retrieval audit ──────────────────────────────────────────────────────────

export function ReportRetrievalAudit({ report }: { report: ReportPayload }) {
  const audit = report.retrieval_audit;
  if (!audit) return null;

  const droppedTotal = audit.dropped_count + audit.below_floor_count;

  return (
    <DocumentSection id="retrieval-audit" figure="08" title="Retrieval audit">
      <p className="section-intro">
        Search never saw the raw pitch. The Validated Idea Brief was decomposed into targeted facets, scoped to
        high-signal domains, fully scraped, and every page passed a strict relevance gate at{' '}
        ≥ {audit.min_confidence.toFixed(2)} before it could reach the courtroom. Anything weaker was dropped — the
        counts below are on record.
      </p>

      <div className="report-verdict-brief">
        <div>
          <span>BRIEF USED</span>
          <p>
            {audit.brief_used === 'validated_brief'
              ? 'Validated Idea Brief (grilling)'
              : 'Derived from the case filing'}
          </p>
        </div>
        <div>
          <span>PIPELINE</span>
          <p>
            {audit.providers.length ? audit.providers.join(' + ') : 'keyless sources'} · scrape: {audit.scrape}
          </p>
        </div>
        <div>
          <span>OUTCOME</span>
          <p>
            {audit.survivors} kept · {droppedTotal} dropped · {audit.retries} refinement
            {audit.retries === 1 ? '' : 's'}
          </p>
        </div>
      </div>

      <div className="ruling-block">
        <p className="document-subhead">Retrieval attempts</p>
        <div className="report-table">
          <div className="report-table-head">
            <span>ATTEMPT</span>
            <span>QUERIES</span>
            <span>DISCOVERED</span>
            <span>SCRAPED</span>
            <span>SURVIVORS</span>
            <span>DROPPED</span>
          </div>
          {audit.attempts.map((a) => (
            <div className="report-table-row" key={a.attempt}>
              <b>{a.attempt === 1 ? 'Initial facets' : `Refinement ${a.attempt - 1}`}</b>
              <span>{a.queries.length}</span>
              <span>{a.discovered}</span>
              <span>{a.scraped}</span>
              <span>
                <Mark tone="support">{a.survivors}</Mark>
              </span>
              <span>{a.dropped}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="ruling-block">
        <p className="document-subhead">Search facets & domain scopes</p>
        <div className="brief-grid-document">
          {audit.facets.map((f) => (
            <div key={f.id}>
              <span>
                {f.facet.toUpperCase()} · {f.id}
              </span>
              <p>
                {f.query}
                <small>{f.domains.length ? f.domains.join(', ') : 'open web'}</small>
              </p>
            </div>
          ))}
        </div>
      </div>

      {audit.survivors_below_target && (
        <div className="unknown-panel">
          <b aria-hidden>!</b>
          <p>
            <strong>Below target.</strong> Only {audit.survivors} source{audit.survivors === 1 ? '' : 's'} passed the{' '}
            {audit.min_confidence.toFixed(2)} relevance gate (target: 4) after {audit.attempts.length} attempt
            {audit.attempts.length === 1 ? '' : 's'}. Evidence coverage is sparse and uncited dimensions are capped at
            30/100.
          </p>
        </div>
      )}

      {audit.limitations.length > 0 && (
        <div className="ruling-block">
          <p className="document-subhead">Retrieval limitations</p>
          <ul className="falsification-list">
            {audit.limitations.map((l, i) => (
              <li key={i}>
                <span>NOTED {pad2(i + 1)}</span>
                {l}
              </li>
            ))}
          </ul>
        </div>
      )}
    </DocumentSection>
  );
}

// ── Citation audit ───────────────────────────────────────────────────────────

export function ReportCitationAudit({ report }: { report: ReportPayload }) {
  const audit = report.citation_audit;
  const unverified = audit.unverified_claims ?? [];
  const flagged = audit.unverified + audit.missing_source;
  const stats = [
    {
      label: 'Grounding rate',
      value: `${Math.round(audit.grounding_rate * 100)}%`,
      hint: `${audit.grounded_claims} of ${audit.total_claims} claims carry a verified citation`,
    },
    {
      label: 'Citation accuracy',
      value: `${(audit.citation_accuracy * 100).toFixed(1)}%`,
      hint: `${audit.verified + audit.fuzzy} of ${audit.total_citations} quotes found in their source`,
    },
    {
      label: 'Verified quotes',
      value: String(audit.verified),
      hint: `${audit.fuzzy} fuzzy match${audit.fuzzy === 1 ? '' : 'es'} accepted`,
    },
    {
      label: 'Failed citations',
      value: String(flagged),
      hint: `${audit.unverified} unverified · ${audit.missing_source} missing source`,
    },
  ];

  return (
    <DocumentSection id="citation-audit" figure="09" title="Citation audit">
      <p className="section-intro">
        Before the verdict was sealed, the guard re-opened every retrieved document and searched for the exact text
        each claim cited. Claims whose quotes could not be found lost their grounding; evidence-dependent dimensions
        without a verified citation were capped at 30/100.
      </p>

      <div className={`audit-banner${audit.passed ? '' : ' audit-failed'}`}>
        <Mark tone={audit.passed ? 'support' : 'against'}>{audit.passed ? 'Guard passed' : 'Gaps found'}</Mark>
        <p>
          {audit.passed
            ? 'At least 80% of claims are grounded in verified quotes. Unverified details are listed below.'
            : 'Fewer than 80% of claims are grounded in verified quotes. Confidence was downgraded and unverified claims are listed below.'}
        </p>
      </div>

      <div className="audit-stats">
        {stats.map((s) => (
          <div className="audit-stat" key={s.label}>
            <span>{s.label.toUpperCase()}</span>
            <b>{s.value}</b>
            <small>{s.hint}</small>
          </div>
        ))}
      </div>

      <div className="ruling-block">
        <p className="document-subhead">How to read this</p>
        <ul className="falsification-list">
          <li>
            <span>VERIFIED</span>
            The quoted text appears in the retrieved source (after whitespace and punctuation normalisation).
          </li>
          <li>
            <span>FUZZY</span>
            The quote closely matches a passage in the source but not verbatim; treated as grounded, still readable.
          </li>
          <li>
            <span>UNVERIFIED</span>
            The quote could not be located; the claim is marked <em>not grounded</em> and never counted as evidence.
          </li>
          <li>
            <span>THE 30-POINT CAP</span>
            Dimensions that need external evidence with zero verified citations cannot score above 30/100, however
            confident the analysis was.
          </li>
        </ul>
      </div>

      {unverified.length > 0 && (
        <div className="ruling-block">
          <p className="document-subhead">Unverified claims ({unverified.length})</p>
          <ul className="falsification-list">
            {unverified.map((u, i) => (
              <li key={i}>
                <span>{u.where.toUpperCase()}</span>
                {u.claim}
                {u.issues.length > 0 && <small className="audit-issues">{u.issues.join(' · ')}</small>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </DocumentSection>
  );
}

// ── Sources queried ─────────────────────────────────────────────────────────

const SOURCE_STATUS_UI: Record<SourceStatus['status'], { label: string; tone: 'support' | 'neutral' | 'quiet' | 'warning' | 'against' }> = {
  ok: { label: 'Collected', tone: 'support' },
  empty: { label: 'No hits', tone: 'neutral' },
  skipped: { label: 'Skipped', tone: 'quiet' },
  error: { label: 'Error', tone: 'against' },
};

export function ReportSources({ report }: { report: ReportPayload }) {
  const sources = report.sources_queried ?? [];
  return (
    <DocumentSection id="sources" figure="11" title="Sources queried">
      <p className="section-intro">
        Every retrieval stage reports what it did. Keyless public sources always run; premium search providers,
        Reddit and LLM deliberation only run when the deployment has their keys. Skipped or errored sources are
        shown, never hidden.
      </p>
      {sources.length === 0 ? (
        <p className="section-intro">No source status was recorded for this hearing.</p>
      ) : (
        <div className="sources-grid">
          {sources.map((s) => {
            const ui = SOURCE_STATUS_UI[s.status] ?? SOURCE_STATUS_UI.empty;
            return (
              <div className="source-card" key={s.id}>
                <div className="source-card-head">
                  <b>{s.label}</b>
                  <Mark tone={ui.tone}>{ui.label}</Mark>
                </div>
                <span className="source-card-meta">KEPT {s.count}</span>
                {s.note ? <p>{s.note}</p> : null}
              </div>
            );
          })}
        </div>
      )}
    </DocumentSection>
  );
}

// ── Method & provenance ──────────────────────────────────────────────────────

export function ReportMethod({
  report,
  run,
  mode,
}: {
  report: ReportPayload;
  run: RunRecord;
  mode: 'owner' | 'public';
}) {
  const limitations = report.limitations ?? [];
  return (
    <DocumentSection id="method" figure="12" title="Method, provenance & limits">
      <p className="section-intro">
        A verdict is only as honest as its caveats. This is how the hearing was run and where its evidence stops.
      </p>

      <div className="brief-grid-document">
        <div>
          <span>ENGINE</span>
          <p>
            {report.engine.label}
            {report.engine.model ? ` · ${report.engine.model}` : ''}
          </p>
        </div>
        <div>
          <span>RUBRIC</span>
          <p>
            {report.scoring.rubric} ({report.scoring.weights_version})
          </p>
        </div>
        <div>
          <span>HEARING</span>
          <p>
            v{run.version} · plan {run.plan} · run {run.id.slice(0, 8)}
          </p>
        </div>
        <div>
          <span>SEALED</span>
          <p>{fmtDateTime(report.generated_at)}</p>
        </div>
        <div>
          <span>CITATIONS CHECKED</span>
          <p>{report.citation_audit.total_citations}</p>
        </div>
        <div>
          <span>EVIDENCE ENVELOPE</span>
          <p>auditova.evidence-envelope/v1</p>
        </div>
      </div>

      <div className="ruling-block">
        <p className="document-subhead">Limitations on record</p>
        {limitations.length === 0 ? (
          <p className="section-intro">No limitations were recorded.</p>
        ) : (
          <ul className="falsification-list">
            {limitations.map((l, i) => (
              <li key={i}>
                <span>LIMITATION {pad2(i + 1)}</span>
                {l}
              </li>
            ))}
          </ul>
        )}
      </div>

      {report.judge_verdict_overridden && (
        <div className="unknown-panel">
          <b aria-hidden>!</b>
          <p>
            <strong>Verdict restored to the score band.</strong> The deliberation engine proposed a verdict outside
            the evidence-capped score band, so the deterministic ruling was restored — the arithmetic and the verdict
            cannot disagree.
          </p>
        </div>
      )}

      <p className="cites-note">
        <ShieldCheck size={14} aria-hidden />
        <span>
          {mode === 'owner'
            ? 'Download the Evidence Envelope from the toolbar to get every claim, the exact matched quote, the source URL and a SHA-256 hash of each retrieved document, sealed by an integrity hash over the whole record.'
            : 'The report owner can export the verifiable Evidence Envelope: every claim, matched quote, source URL and a SHA-256 hash of each retrieved document, sealed by one integrity hash.'}
        </span>
      </p>
    </DocumentSection>
  );
}
