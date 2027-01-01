import { Gavel, Scale, Swords } from 'lucide-react';
import type { EvidenceRow, ReportPayload, SideBrief, Verdict } from '@/lib/types';
import { VERDICT_UI, VerdictBadge } from '@/components/VerdictBadge';
import { CitationList, GroundedChip } from './Citations';
import { SectionHeading } from './Section';

function SideCard({
  side,
  brief,
  evidence,
  label,
}: {
  side: 'prosecution' | 'defense';
  brief: SideBrief;
  evidence: EvidenceRow[];
  label: string;
}) {
  const isPros = side === 'prosecution';
  return (
    <div className={`rounded-[4px] border bg-parchment-light ${isPros ? 'border-oxblood/25' : 'border-forest/25'}`}>
      <div
        className={`flex items-center gap-2 border-b px-4 py-3 ${
          isPros ? 'border-oxblood/20 bg-oxblood/[0.05]' : 'border-forest/20 bg-forest/[0.06]'
        }`}
      >
        <span className={`docket ${isPros ? 'text-oxblood' : 'text-forest'}`}>
          {isPros ? 'For the prosecution' : 'For the defense'}
        </span>
        <span className="docket-sm ml-auto text-ink-muted">{label}</span>
      </div>
      <div className="p-4 sm:p-5">
        <p className="font-display text-[1.08rem] font-medium leading-snug text-ink">{brief.thesis}</p>
        <ol className="mt-4 space-y-4">
          {brief.points.map((p, i) => (
            <li key={p.id || i} className="border-t border-rule pt-3.5 first:border-t-0 first:pt-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="mono text-[11px] font-semibold text-ink-muted">{String(i + 1).padStart(2, '0')}</span>
                <span className="pill capitalize">{p.weight} point</span>
                <GroundedChip grounded={p.grounded} />
              </div>
              <p className="mt-1.5 text-[15px] leading-relaxed text-ink-soft">{p.claim}</p>
              <CitationList citations={p.citations} evidence={evidence} compact emptyLabel="No verified citation for this argument." />
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export function ReportDebate({ report, evidence }: { report: ReportPayload; evidence: EvidenceRow[] }) {
  const debate = report.debate;
  const rounds = debate?.rounds ?? [];
  return (
    <section id="debate" className="scroll-mt-24">
      <SectionHeading
        eyebrow="Adversarial hearing"
        title="Opening statements & cross-examination"
        intro="Two advocates argue the same evidence. The prosecution makes the strongest evidence-backed case for killing or pivoting the idea; the defense makes the strongest evidence-backed case for building it. Every argument must quote its source or be marked ungrounded."
      />

      <div className="mb-3 flex items-center gap-2">
        <Scale className="h-4 w-4 text-brass-dark" aria-hidden />
        <h3 className="font-display text-xl">Opening statements</h3>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <SideCard side="prosecution" brief={debate.opening.prosecution} evidence={evidence} label="Bear case" />
        <SideCard side="defense" brief={debate.opening.defense} evidence={evidence} label="Bull case" />
      </div>

      {rounds.length > 0 && (
        <div className="mt-10 space-y-6">
          <div className="flex items-center gap-2">
            <Swords className="h-4 w-4 text-brass-dark" aria-hidden />
            <h3 className="font-display text-xl">Cross-examination</h3>
          </div>
          {rounds.map((round) => (
            <div key={round.round}>
              <p className="docket mb-3 text-ink-muted">
                Round {round.round} · each side answers the other&rsquo;s strongest point
              </p>
              <div className="grid gap-4 lg:grid-cols-2">
                <SideCard side="prosecution" brief={round.prosecution} evidence={evidence} label={`Prosecution · round ${round.round}`} />
                <SideCard side="defense" brief={round.defense} evidence={evidence} label={`Defense · round ${round.round}`} />
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function verdictBlurb(verdict: Verdict): string {
  if (verdict === 'BUILD') return 'The evidence supports proceeding to a focused build or paid pilot.';
  if (verdict === 'PIVOT') return 'The core insight may be real, but the current form needs a material change.';
  return 'The evidence does not support the idea in its current form.';
}

export function ReportRuling({ report, evidence }: { report: ReportPayload; evidence: EvidenceRow[] }) {
  const ruling = report.ruling;
  const ui = VERDICT_UI[report.verdict];
  const plan = ruling.action_plan ?? [];
  const pivots = ruling.pivots ?? [];
  const conditions = ruling.change_conditions ?? [];
  return (
    <section id="ruling" className="scroll-mt-24">
      <SectionHeading
        eyebrow="The bench decides"
        title={'The judge’s ruling'}
        intro="The verdict follows mechanically from the evidence-capped weighted score: BUILD at 68+, PIVOT at 45–67.9, KILL below 45. The ruling explains why, what would change the judge&rsquo;s mind, and exactly what to test next."
      />

      <div className="overflow-hidden rounded-[5px] border border-ink/15 bg-parchment-light shadow-card">
        <div className="flex flex-col gap-4 border-b border-rule p-5 sm:flex-row sm:items-center sm:justify-between sm:p-7">
          <div className="flex items-start gap-4">
            <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full ${ui.soft} ${ui.text}`}>
              <Gavel className="h-5 w-5" aria-hidden />
            </span>
            <div>
              <p className="docket text-ink-muted">Verdict · {ui.label}</p>
              <h3 className="mt-1 font-display text-2xl leading-tight sm:text-[1.7rem]">{ruling.headline}</h3>
              <p className="mt-1.5 text-sm text-ink-muted">{verdictBlurb(report.verdict)}</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-4 sm:flex-col sm:items-end">
            <VerdictBadge verdict={report.verdict} variant="stamp" size="md" />
            <span className="docket-sm text-ink-muted">
              Confidence: {report.confidence}
              {ruling.claims_verified === false ? ' · claims unverified' : ''}
            </span>
          </div>
        </div>

        <div className="p-5 sm:p-7">
          <p className="text-[16px] leading-[1.75] text-ink-soft">{ruling.reasoning}</p>

          {ruling.reasons.length > 0 && (
            <div className="mt-7">
              <p className="docket text-brass-dark">Reasons for the ruling</p>
              <ol className="mt-3 space-y-4">
                {ruling.reasons.map((r, i) => (
                  <li key={i} className="rounded-[4px] border border-rule bg-parchment/60 p-4">
                    <div className="flex flex-wrap items-start gap-2">
                      <span className="mono mt-0.5 text-[11px] font-semibold text-brass-dark">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold leading-snug text-ink">{r.title}</p>
                        <p className="mt-1 text-sm leading-relaxed text-ink-soft">{r.detail}</p>
                      </div>
                      <GroundedChip grounded={r.grounded} />
                    </div>
                    <CitationList citations={r.citations} evidence={evidence} compact emptyLabel="Reason drawn from the filing and scorecard, not an external quote." />
                  </li>
                ))}
              </ol>
            </div>
          )}

          <div className="mt-7 grid gap-4 lg:grid-cols-2">
            <div className="rounded-[4px] border border-oxblood/25 bg-oxblood/[0.04] p-5">
              <p className="docket text-oxblood">The kill assumption</p>
              <p className="mt-2.5 font-display text-[1.1rem] leading-snug text-ink">{ruling.kill_assumption.assumption}</p>
              {ruling.kill_assumption.why && (
                <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                  <span className="font-semibold text-ink">Why it matters: </span>
                  {ruling.kill_assumption.why}
                </p>
              )}
              {ruling.kill_assumption.test && (
                <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                  <span className="font-semibold text-ink">Cheapest test: </span>
                  {ruling.kill_assumption.test}
                </p>
              )}
            </div>
            <div className="rounded-[4px] border border-forest/25 bg-forest/[0.04] p-5">
              <p className="docket text-forest">What would change the verdict</p>
              {conditions.length === 0 ? (
                <p className="mt-2.5 text-sm text-ink-muted">No change conditions were recorded.</p>
              ) : (
                <ul className="mt-2.5 space-y-2">
                  {conditions.map((c, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm leading-relaxed text-ink-soft">
                      <span className="mono mt-0.5 shrink-0 text-[11px] font-semibold text-forest">
                        {String(i + 1).padStart(2, '0')}
                      </span>
                      {c}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {pivots.length > 0 && (
            <div className="mt-7">
              <p className="docket text-brass-dark">Pivots the evidence points toward</p>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {pivots.map((p, i) => (
                  <div key={i} className="rounded-[4px] border border-rule bg-parchment/60 p-4">
                    <p className="docket-sm text-brass-dark">{p.type}</p>
                    <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{p.description}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {plan.length > 0 && (
            <div className="mt-7">
              <p className="docket text-brass-dark">The 14-day test plan</p>
              <div className="mt-3 overflow-hidden rounded-[4px] border border-rule">
                <table className="w-full border-collapse text-left text-sm">
                  <thead className="hidden bg-ink/[0.04] sm:table-header-group">
                    <tr>
                      <th className="docket-sm w-32 px-4 py-2.5 font-semibold text-ink-muted">When</th>
                      <th className="docket-sm px-4 py-2.5 font-semibold text-ink-muted">Action</th>
                      <th className="docket-sm w-[32%] px-4 py-2.5 font-semibold text-ink-muted">Success metric</th>
                    </tr>
                  </thead>
                  <tbody>
                    {plan.map((step, i) => (
                      <tr key={i} className="border-t border-rule align-top first:border-t-0">
                        <td className="px-4 py-3">
                          <span className="mono inline-block rounded-[3px] border border-brass/40 bg-brass/[0.08] px-2 py-0.5 text-[11px] font-semibold text-brass-dark">
                            {step.day}
                          </span>
                        </td>
                        <td className="px-4 py-3 leading-relaxed text-ink-soft">{step.action}</td>
                        <td className="px-4 py-3 text-[13px] leading-relaxed text-ink-muted">{step.success_metric}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
