import { Check, CircleAlert, ExternalLink, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { CitationStatus, EvidenceRow, VerifiedCitation } from '@/lib/types';
import { Mark } from './Section';

export const CITATION_STATUS_UI: Record<CitationStatus, { label: string; tone: string }> = {
  verified: { label: 'Verified', tone: 'mark-support' },
  fuzzy: { label: 'Fuzzy match', tone: 'mark-warning' },
  unverified: { label: 'Unverified', tone: 'mark-against' },
  missing_source: { label: 'Missing source', tone: 'mark-against' },
};

export function GroundedChip({ grounded }: { grounded: boolean }) {
  return grounded ? (
    <Mark tone="support">Grounded</Mark>
  ) : (
    <Mark tone="against">Not grounded</Mark>
  );
}

export function StatusIcon({ status }: { status: CitationStatus }) {
  if (status === 'verified') return <Check size={12} aria-hidden />;
  if (status === 'fuzzy') return <TriangleAlert size={12} aria-hidden />;
  return <CircleAlert size={12} aria-hidden />;
}

/**
 * Renders the verified citations attached to a claim (dimension, exhibit,
 * debate point or judge reason). Each citation links to its evidence exhibit
 * and outward to the live source, and shows the exact quote the guard
 * matched — styled with the reference evidence-provenance / evidence-excerpt
 * classes so quotes read like verbatim excerpts on the case file.
 */
export function CitationList({
  citations,
  evidence,
  emptyLabel = 'No verified external citation.',
  compact = false,
}: {
  citations: VerifiedCitation[];
  evidence: EvidenceRow[];
  emptyLabel?: string;
  compact?: boolean;
}) {
  if (!citations || citations.length === 0) {
    return <p className="section-intro citation-empty">{emptyLabel}</p>;
  }
  const byCode = new Map(evidence.map((e) => [e.code, e]));
  return (
    <ul className={compact ? 'citation-list' : 'citation-list citation-list-full'}>
      {citations.map((c, i) => {
        const doc = byCode.get(c.code);
        const ui = CITATION_STATUS_UI[c.status] ?? CITATION_STATUS_UI.unverified;
        const href = c.url || doc?.url || '#evidence';
        const label = c.source_label || doc?.source_label || doc?.source || '';
        return (
          <li key={`${c.code}-${i}`} className="citation-item">
            <div className="evidence-provenance">
              <a className="cite-code" href={`#evidence-${c.code}`} title={`Jump to evidence ${c.code}`}>
                {c.code}
              </a>
              <span className={`mark ${ui.tone}`}>
                <StatusIcon status={c.status} /> {ui.label} {Math.round((c.similarity ?? 0) * 100)}%
              </span>
              {label ? <span>{label}</span> : null}
              <a className="cite-source" href={href} target="_blank" rel="noopener noreferrer nofollow">
                Source <ExternalLink size={12} aria-hidden />
              </a>
            </div>
            <blockquote className="evidence-excerpt">
              <span>VERBATIM QUOTE</span>
              <p>{c.quote}</p>
            </blockquote>
            {c.status !== 'verified' && c.matched_text && (
              <p className="citation-closest">
                Closest passage found in the source: <em>“{c.matched_text}”</em>
              </p>
            )}
            {doc ? <small className="citation-doc">{doc.title}</small> : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Inline note used under scorecards and exhibit lists. */
export function CitesNote() {
  return (
    <p className="cites-note">
      <ShieldCheck size={14} aria-hidden />
      <span>
        Every claim above is checked by the Citation-Faithfulness Guard: a claim is marked grounded only when its
        quoted text is found in the retrieved source. Click any exhibit code to read the source record.
      </span>
    </p>
  );
}
