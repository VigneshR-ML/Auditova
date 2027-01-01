import { ExternalLink, FileText, ShieldCheck } from 'lucide-react';
import type { EvidenceRow, Exhibit, ExhibitKind, ReportPayload } from '@/lib/types';
import { CitationList, GroundedChip } from './Citations';
import { SectionHeading, fmtDate } from './Section';

const KIND_UI: Record<ExhibitKind, { label: string; cls: string }> = {
  pain_point: { label: 'Pain point', cls: 'border-oxblood/25 bg-oxblood/[0.06] text-oxblood' },
  demand_signal: { label: 'Demand signal', cls: 'border-forest/25 bg-forest/[0.07] text-forest' },
  pricing_signal: { label: 'Pricing signal', cls: 'border-brass/35 bg-brass/[0.10] text-brass-dark' },
  competitor: { label: 'Competitor', cls: 'border-ink/20 bg-ink/[0.05] text-ink' },
  market_signal: { label: 'Market signal', cls: 'border-forest/25 bg-forest/[0.07] text-forest' },
  risk_signal: { label: 'Risk signal', cls: 'border-oxblood/25 bg-oxblood/[0.06] text-oxblood' },
};

const STRENGTH_UI: Record<Exhibit['strength'], { label: string; cls: string }> = {
  strong: { label: 'Strong evidence', cls: 'border-ink/25 bg-ink/[0.06] text-ink' },
  moderate: { label: 'Moderate evidence', cls: 'border-ink/15 bg-transparent text-ink-soft' },
  weak: { label: 'Weak evidence', cls: 'border-ink/10 bg-transparent text-ink-muted' },
};

const DOC_KIND_LABEL: Record<string, string> = {
  pain_point: 'Pain point',
  demand_signal: 'Demand signal',
  pricing_signal: 'Pricing signal',
  competitor: 'Competitor',
  market_signal: 'Market signal',
  risk_signal: 'Risk signal',
  other: 'Background',
  general: 'Background',
};

export function CitesNote() {
  return (
    <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-ink-muted">
      <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-forest" aria-hidden />
      Every claim above is checked by the Citation-Faithfulness Guard: a claim is marked grounded only when its
      quoted text is found in the retrieved source. Click any exhibit code to read the source record.
    </p>
  );
}

export function ReportExhibits({ report, evidence }: { report: ReportPayload; evidence: EvidenceRow[] }) {
  const exhibits = report.exhibits ?? [];
  const bySource = report.evidence_by_source ?? [];

  return (
    <>
      <section id="exhibits" className="scroll-mt-24">
        <SectionHeading
          eyebrow="The evidence, organised"
          title="Exhibits"
          intro="Each exhibit is a finding the hearing could ground in retrieved public evidence — a pain point, a competitor, a pricing or demand signal, a market fact or a risk. Strength reflects how much cited evidence stands behind it."
        />
        {exhibits.length === 0 ? (
          <div className="card border-dashed p-7 text-center">
            <p className="font-display text-lg">No exhibits could be grounded.</p>
            <p className="mx-auto mt-2 max-w-lg text-sm leading-relaxed text-ink-muted">
              The hearing did not retrieve enough on-topic public evidence to support any exhibit. The scorecard
              reflects that: dimensions without verified citations are capped at 30/100.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {exhibits.map((e) => {
              const kind = KIND_UI[e.kind] ?? KIND_UI.competitor;
              const strength = STRENGTH_UI[e.strength] ?? { label: 'Evidence', cls: 'border-ink/15 bg-transparent text-ink-soft' };
              return (
                <article key={e.id} className="card flex flex-col p-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="mono text-[11px] font-semibold text-ink-muted">{e.id}</span>
                    <span className={`pill border ${kind.cls}`}>{kind.label}</span>
                    <span className="ml-auto flex flex-wrap items-center gap-1.5">
                      <GroundedChip grounded={e.grounded} />
                      <span className={`pill border ${strength.cls}`}>{strength.label}</span>
                    </span>
                  </div>
                  <h3 className="mt-3 text-[1.15rem] leading-snug">{e.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-soft">{e.detail}</p>
                  {e.platform && <p className="docket-sm mt-3 text-ink-muted">Found on {e.platform}</p>}
                  <div className="mt-auto">
                    <CitationList
                      citations={e.citations}
                      evidence={evidence}
                      emptyLabel="No verified citation — this exhibit was not shown to the court."
                    />
                  </div>
                  {e.primary_url && (
                    <a
                      href={e.primary_url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-oxblood hover:underline"
                    >
                      Open primary source <ExternalLink className="h-3 w-3" aria-hidden />
                    </a>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* ── Evidence dossier ─────────────────────────────────────────────── */}
      <section id="evidence" className="scroll-mt-24">
        <SectionHeading
          eyebrow="The docket"
          title="Evidence dossier"
          intro="Every document retrieved and kept for this hearing, re-numbered by relevance after off-topic noise was pruned. Each record carries the SHA-256 hash of the text as retrieved, so the Evidence Envelope export can prove what was cited."
        />

        {bySource.length > 0 && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="docket-sm text-ink-muted">Sources in this dossier</span>
            {bySource.map((s) => (
              <span key={s.source} className="pill">
                {s.label} <span className="mono text-ink-muted">×{s.count}</span>
              </span>
            ))}
          </div>
        )}

        {evidence.length === 0 ? (
          <div className="card border-dashed p-7 text-center text-sm text-ink-muted">
            No public evidence documents were retained for this hearing.
          </div>
        ) : (
          <div className="space-y-3">
            {evidence.map((e) => (
              <article key={e.id} id={`evidence-${e.code}`} className="card-flat scroll-mt-24 p-4 sm:p-5">
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`#evidence-${e.code}`}
                    className="mono rounded-[3px] bg-ink px-2 py-0.5 text-[11px] font-semibold text-parchment"
                  >
                    {e.code}
                  </a>
                  <span className="pill">{e.source_label}</span>
                  <span className="docket-sm text-ink-muted">{DOC_KIND_LABEL[e.kind] ?? 'Background'}</span>
                  <a
                    href={e.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-oxblood hover:underline"
                  >
                    Open source <ExternalLink className="h-3 w-3" aria-hidden />
                  </a>
                </div>
                <h3 className="mt-2.5 text-[1.05rem] leading-snug">
                  <a href={e.url} target="_blank" rel="noopener noreferrer nofollow" className="hover:text-oxblood">
                    {e.title}
                  </a>
                </h3>
                {e.snippet && <p className="mt-2 text-sm leading-relaxed text-ink-soft">{e.snippet}</p>}
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-ink-muted">
                  {e.author && <span>By {e.author}</span>}
                  {e.published_at && <span>Published {fmtDate(e.published_at)}</span>}
                  <span>Retrieved {fmtDate(e.retrieved_at)}</span>
                  <span>Relevance {Math.round((e.relevance ?? 0) * 100)}%</span>
                  <span className="mono inline-flex items-center gap-1" title={`SHA-256 of retrieved content: ${e.content_hash}`}>
                    <FileText className="h-3 w-3" aria-hidden /> {e.content_hash.slice(0, 12)}…
                  </span>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </>
  );
}
