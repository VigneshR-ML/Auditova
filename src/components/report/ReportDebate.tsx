import type { EvidenceRow, ReportPayload, SideBrief } from '@/lib/types';
import { VerdictBadge } from '@/components/VerdictBadge';
import { CitationList, GroundedChip } from './Citations';
import { DocumentSection, Mark } from './Section';

const pad2 = (n: number) => String(n).padStart(2, '0');

function HearingSide({
  side,
  brief,
  evidence,
}: {
  side: 'prosecution' | 'defense';
  brief: SideBrief;
  evidence: EvidenceRow[];
}) {
  const isPros = side === 'prosecution';
  // The reference tones: red = arguing against the idea, green = for it.
  const tone = isPros ? 'against' : 'support';
  return (
    <article className={`hearing-side hearing-${tone}`}>
      <header>
        <div>
          <span>{isPros ? 'PROSECUTION / BEAR CASE' : 'DEFENSE / BULL CASE'}</span>
          <b>{brief.points.length}</b>
        </div>
        <Mark tone={tone}>{isPros ? 'Argues against' : 'Argues for'}</Mark>
      </header>
      <p className="hearing-claim">{brief.thesis}</p>
      <ol className="hearing-points">
        {brief.points.map((p, i) => (
          <li key={p.id || i}>
            <div className="evidence-provenance">
              <span>
                {pad2(i + 1)} · {p.weight.toUpperCase()} POINT
              </span>
              <GroundedChip grounded={p.grounded} />
            </div>
            <p>{p.claim}</p>
            <CitationList
              citations={p.citations}
              evidence={evidence}
              compact
              emptyLabel="No verified citation for this argument."
            />
          </li>
        ))}
      </ol>
    </article>
  );
}

export function ReportDebate({ report, evidence }: { report: ReportPayload; evidence: EvidenceRow[] }) {
  const debate = report.debate;
  const rounds = debate?.rounds ?? [];
  return (
    <DocumentSection id="debate" figure="06" title="The courtroom hearing">
      <div className="courtroom-hearing">
        <div className="hearing-intro">
          <div>
            <span>THE HEARING</span>
            <h3>Same exhibits. Opposing readings.</h3>
          </div>
          <p>
            Two advocates argue the same evidence. Every argument must quote its source or be marked ungrounded — the
            hearing does not hide disagreement behind one blended score.
          </p>
        </div>
        <div className="argument-columns">
          <HearingSide side="prosecution" brief={debate.opening.prosecution} evidence={evidence} />
          <HearingSide side="defense" brief={debate.opening.defense} evidence={evidence} />
        </div>
        {rounds.map((round) => (
          <div key={round.round} className="hearing-round">
            <p className="hearing-round-label">
              Cross-examination · round {round.round} — each side answers the other&rsquo;s strongest point
            </p>
            <div className="argument-columns">
              <HearingSide side="prosecution" brief={round.prosecution} evidence={evidence} />
              <HearingSide side="defense" brief={round.defense} evidence={evidence} />
            </div>
          </div>
        ))}
      </div>
    </DocumentSection>
  );
}

function verdictBlurb(verdict: 'BUILD' | 'PIVOT' | 'KILL'): string {
  if (verdict === 'BUILD') return 'The evidence supports proceeding to a focused build or paid pilot.';
  if (verdict === 'PIVOT') return 'The core insight may be real, but the current form needs a material change.';
  return 'The evidence does not support the idea in its current form.';
}

export function ReportRuling({ report, evidence }: { report: ReportPayload; evidence: EvidenceRow[] }) {
  const ruling = report.ruling;
  const plan = ruling.action_plan ?? [];
  const pivots = ruling.pivots ?? [];
  const conditions = ruling.change_conditions ?? [];

  return (
    <DocumentSection id="ruling" figure="07" title="The judge's ruling">
      <p className="section-intro">
        The verdict follows mechanically from the evidence-capped weighted score: BUILD at 68+, PIVOT at 45–67.9, KILL
        below 45. The ruling explains why, what would change the judge&rsquo;s mind, and exactly what to test next.
      </p>

      <div className="jury-ruling">
        <div>
          <span>JUDGE / RULING</span>
          <strong>{ruling.headline}</strong>
          <p>{ruling.reasoning}</p>
        </div>
        <div>
          <span>VERDICT</span>
          <VerdictBadge verdict={report.verdict} />
          <p>
            Confidence {report.confidence}
            {ruling.claims_verified === false ? ' · claims unverified' : ''}. {verdictBlurb(report.verdict)}
          </p>
        </div>
      </div>

      {ruling.reasons.length > 0 && (
        <div className="ruling-block">
          <p className="document-subhead">Reasons for the ruling</p>
          <ul className="falsification-list">
            {ruling.reasons.map((r, i) => (
              <li key={i}>
                <span>
                  REASON {pad2(i + 1)}
                  {r.grounded ? '' : ' · NOT GROUNDED'}
                </span>
                <strong>{r.title}.</strong> {r.detail}
                <CitationList
                  citations={r.citations}
                  evidence={evidence}
                  compact
                  emptyLabel="Reason drawn from the filing and scorecard, not an external quote."
                />
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="ruling-block">
        <div className="opinion-columns">
          <div>
            <p className="document-subhead">The kill assumption</p>
            <div className="unknown-panel">
              <b aria-hidden>!</b>
              <p>
                <strong>{ruling.kill_assumption.assumption}</strong>
                {ruling.kill_assumption.why ? ` Why it matters: ${ruling.kill_assumption.why}` : ''}
                {ruling.kill_assumption.test ? ` Cheapest test: ${ruling.kill_assumption.test}` : ''}
              </p>
            </div>
          </div>
          <div>
            <p className="document-subhead">What would change the verdict</p>
            {conditions.length === 0 ? (
              <p className="section-intro">No change conditions were recorded.</p>
            ) : (
              <ul className="falsification-list">
                {conditions.map((c, i) => (
                  <li key={i}>
                    <span>CONDITION {pad2(i + 1)}</span>
                    {c}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      {pivots.length > 0 && (
        <div className="ruling-block">
          <p className="document-subhead">Pivots the evidence points toward</p>
          <div className="alternative-grid">
            {pivots.map((p, i) => (
              <article key={i}>
                <span>PIVOT {pad2(i + 1)}</span>
                <h3>{p.type}</h3>
                <p>{p.description}</p>
              </article>
            ))}
          </div>
        </div>
      )}

      {plan.length > 0 && (
        <div className="ruling-block">
          <p className="document-subhead">The 14-day test plan</p>
          <div className="validation-brief">
            {plan.map((step, i) => (
              <div key={i}>
                <span>{step.day.toUpperCase()}</span>
                <p>{step.action}</p>
                <small>Success: {step.success_metric}</small>
              </div>
            ))}
          </div>
        </div>
      )}
    </DocumentSection>
  );
}
