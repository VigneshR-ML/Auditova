import { Check, CircleAlert, ExternalLink, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { CitationStatus, EvidenceRow, VerifiedCitation } from '@/lib/types';

export const CITATION_STATUS_UI: Record<CitationStatus, { label: string; cls: string }> = {
  verified: { label: 'Verified', cls: 'text-forest bg-forest/[0.08] border-forest/25' },
  fuzzy: { label: 'Fuzzy match', cls: 'text-brass-dark bg-brass/[0.10] border-brass/35' },
  unverified: { label: 'Unverified', cls: 'text-oxblood bg-oxblood/[0.07] border-oxblood/25' },
  missing_source: { label: 'Missing source', cls: 'text-oxblood bg-oxblood/[0.07] border-oxblood/25' },
};

export function GroundedChip({ grounded, className = '' }: { grounded: boolean; className?: string }) {
  if (grounded) {
    return (
      <span className={`inline-flex items-center gap-1 rounded-[3px] border border-forest/25 bg-forest/[0.07] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-forest ${className}`}>
        <ShieldCheck className="h-3 w-3" aria-hidden /> Grounded
      </span>
    );
  }
  return (
    <span className={`inline-flex items-center gap-1 rounded-[3px] border border-oxblood/30 bg-oxblood/[0.07] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-oxblood ${className}`}>
      <CircleAlert className="h-3 w-3" aria-hidden /> Not grounded
    </span>
  );
}

export function StatusIcon({ status }: { status: CitationStatus }) {
  if (status === 'verified') return <Check className="h-3.5 w-3.5 text-forest" aria-hidden />;
  if (status === 'fuzzy') return <TriangleAlert className="h-3.5 w-3.5 text-brass-dark" aria-hidden />;
  return <CircleAlert className="h-3.5 w-3.5 text-oxblood" aria-hidden />;
}

/**
 * Renders the verified citations attached to a claim (dimension, exhibit,
 * debate point or judge reason). Each citation links to its evidence exhibit
 * and outward to the live source, and shows the exact quote the guard matched.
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
    return <p className="mt-2 text-[13px] italic text-ink-muted">{emptyLabel}</p>;
  }
  const byCode = new Map(evidence.map((e) => [e.code, e]));
  return (
    <ul className={`space-y-2 ${compact ? 'mt-1.5' : 'mt-2.5'}`}>
      {citations.map((c, i) => {
        const doc = byCode.get(c.code);
        const ui = CITATION_STATUS_UI[c.status] ?? CITATION_STATUS_UI.unverified;
        const href = c.url || doc?.url || '#evidence';
        const label = c.source_label || doc?.source_label || doc?.source || '';
        return (
          <li key={`${c.code}-${i}`} className="rounded-[3px] border border-rule bg-parchment/70 p-2.5 sm:p-3">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <a
                href={`#evidence-${c.code}`}
                className="mono rounded-[3px] border border-ink/20 bg-parchment-light px-1.5 py-0.5 text-[11px] font-semibold text-ink transition-colors hover:border-oxblood hover:text-oxblood"
                title={`Jump to evidence ${c.code}`}
              >
                {c.code}
              </a>
              <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ui.cls}`}>
                <StatusIcon status={c.status} />
                {ui.label}
                <span className="font-mono font-normal opacity-75">{Math.round((c.similarity ?? 0) * 100)}%</span>
              </span>
              {label && <span className="docket-sm text-ink-muted">{label}</span>}
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-ink-muted transition-colors hover:text-oxblood"
              >
                Source <ExternalLink className="h-3 w-3" aria-hidden />
              </a>
            </div>
            <blockquote className="quote-block mt-2">
              <span className="text-ink-muted">“</span>
              {c.quote}
              <span className="text-ink-muted">”</span>
            </blockquote>
            {c.status !== 'verified' && c.matched_text && (
              <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                Closest passage found in the source: <span className="italic">“{c.matched_text}”</span>
              </p>
            )}
            {doc && (
              <p className="mt-1.5 truncate text-xs text-ink-muted" title={doc.title}>
                {doc.title}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
