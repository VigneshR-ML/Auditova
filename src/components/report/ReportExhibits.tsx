import { ExternalLink } from 'lucide-react';
import type { EvidenceRow, Exhibit, ExhibitKind, ReportPayload } from '@/lib/types';
import { CitationList, GroundedChip } from './Citations';
import { DocumentSection, Mark, fmtDate } from './Section';

const KIND_UI: Record<ExhibitKind, { label: string; tone: 'neutral' | 'support' | 'against' | 'warning' | 'research' }> = {
  pain_point: { label: 'Pain point', tone: 'against' },
  demand_signal: { label: 'Demand signal', tone: 'support' },
  pricing_signal: { label: 'Pricing signal', tone: 'warning' },
  competitor: { label: 'Competitor', tone: 'research' },
  market_signal: { label: 'Market signal', tone: 'research' },
  risk_signal: { label: 'Risk signal', tone: 'warning' },
};

const STRENGTH_UI: Record<Exhibit['strength'], { label: string; tone: 'neutral' | 'quiet' }> = {
  strong: { label: 'Strong evidence', tone: 'neutral' },
  moderate: { label: 'Moderate evidence', tone: 'neutral' },
  weak: { label: 'Weak evidence', tone: 'quiet' },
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

const pad3 = (n: number) => String(n).padStart(3, '0');

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toUpperCase();
  } catch {
    return 'UNAVAILABLE';
  }
}

export function ReportExhibits({ report, evidence }: { report: ReportPayload; evidence: EvidenceRow[] }) {
  const exhibits = report.exhibits ?? [];

  return (
    <DocumentSection id="exhibits" figure="05" title="Exhibits on record">
      <p className="section-intro">
        Each exhibit is a finding the hearing could ground in retrieved public evidence — a pain point, a competitor, a
        pricing or demand signal, a market fact or a risk. Strength reflects how much cited evidence stands behind it.
      </p>
      {exhibits.length === 0 ? (
        <div className="unknown-panel">
          <b aria-hidden>!</b>
          <p>
            <strong>No exhibits could be grounded.</strong> The hearing did not retrieve enough on-topic public
            evidence to support any exhibit, so dimensions without verified citations are capped at 30/100.
          </p>
        </div>
      ) : (
        <div className="evidence-list">
          {exhibits.map((e, i) => {
            const kind = KIND_UI[e.kind] ?? KIND_UI.competitor;
            const strength = STRENGTH_UI[e.strength] ?? STRENGTH_UI.moderate;
            return (
              <article key={e.id} className="evidence-row">
                <div>
                  <span>EXHIBIT {pad3(i + 1)}</span>
                  <Mark tone={kind.tone}>{kind.label}</Mark>
                  <GroundedChip grounded={e.grounded} />
                </div>
                <h3>{e.title}</h3>
                <p>{e.detail}</p>
                <div className="evidence-provenance">
                  {e.platform ? <span>FOUND ON {e.platform.toUpperCase()}</span> : null}
                  <Mark tone={strength.tone}>{strength.label}</Mark>
                </div>
                <CitationList
                  citations={e.citations}
                  evidence={evidence}
                  emptyLabel="No verified citation — this exhibit was not shown to the court."
                />
                {e.primary_url ? (
                  <a href={e.primary_url} target="_blank" rel="noopener noreferrer nofollow">
                    Open primary source <ExternalLink size={13} aria-hidden />
                  </a>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </DocumentSection>
  );
}

export function ReportEvidenceDossier({ report, evidence }: { report: ReportPayload; evidence: EvidenceRow[] }) {
  const bySource = report.evidence_by_source ?? [];

  return (
    <DocumentSection id="evidence" figure="10" title="Evidence dossier">
      <p className="section-intro">
        Every document retrieved and kept for this hearing, re-numbered by relevance after off-topic noise was pruned.
        Each record carries the SHA-256 hash of the text as retrieved and its relevance-gate score, so the Evidence
        Envelope export can prove exactly what was cited.
      </p>
      {bySource.length > 0 && (
        <div className="evidence-provenance evidence-source-marks">
          {bySource.map((s) => (
            <Mark key={s.source} tone="research">
              {s.label} ×{s.count}
            </Mark>
          ))}
        </div>
      )}
      {evidence.length === 0 ? (
        <p className="section-intro">No public evidence documents were retained for this hearing.</p>
      ) : (
        <div className="evidence-list">
          {evidence.map((e) => {
            const gate = (e.metadata?.gate ?? null) as
              | { confidence?: number; grader?: string; icp_match?: number; problem_relevance?: number; evidence_strength?: number }
              | null;
            const relevance = Math.round((e.relevance ?? 0) * 100);
            return (
              <article key={e.id} id={`evidence-${e.code}`} className="evidence-row">
                <div>
                  <span>{e.code}</span>
                  <Mark tone="research">{e.source_label}</Mark>
                  <span>{DOC_KIND_LABEL[e.kind] ?? 'Background'}</span>
                  <a href={e.url} target="_blank" rel="noopener noreferrer nofollow">
                    Open source <ExternalLink size={12} aria-hidden />
                  </a>
                </div>
                <h3>
                  <a href={e.url} target="_blank" rel="noopener noreferrer nofollow">
                    {e.title}
                  </a>
                </h3>
                {e.snippet ? (
                  <blockquote className="evidence-excerpt">
                    <span>VERBATIM EXCERPT</span>
                    <p>{e.snippet}</p>
                  </blockquote>
                ) : null}
                <div className="evidence-provenance">
                  <span>SOURCE / {hostOf(e.url)}</span>
                  <Mark tone="support">Relevance {relevance}%</Mark>
                  {gate ? (
                    <Mark tone="neutral">
                      Gate {Math.round((gate.confidence ?? e.relevance) * 100)}% ·{' '}
                      {gate.grader === 'llm' ? 'LLM-graded' : 'Heuristic'}
                    </Mark>
                  ) : null}
                  {e.author ? <span>BY {e.author}</span> : null}
                  {e.published_at ? <span>PUBLISHED {fmtDate(e.published_at).toUpperCase()}</span> : null}
                  <span>RETRIEVED {fmtDate(e.retrieved_at).toUpperCase()}</span>
                  <span>SHA-256 {e.content_hash.slice(0, 12)}…</span>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </DocumentSection>
  );
}
