import type { ReactNode } from 'react';

/**
 * Reference document section: numbered figure + display title, used inside
 * the `.report-document` card so every block of the report reads like a
 * numbered exhibit in a case file.
 */
export function DocumentSection({
  figure,
  title,
  id,
  children,
}: {
  figure: string;
  title: string;
  id?: string;
  children: ReactNode;
}) {
  return (
    <section className="document-section" id={id}>
      <div className="document-section-title">
        <span>SECTION {figure}</span>
        <h2>{title}</h2>
      </div>
      {children}
    </section>
  );
}

export type MarkTone = 'neutral' | 'support' | 'against' | 'warning' | 'research' | 'quiet';

/** Small evidence-system status tag. */
export function Mark({
  tone = 'neutral',
  className,
  children,
}: {
  tone?: MarkTone;
  className?: string;
  children: ReactNode;
}) {
  return <span className={`mark mark-${tone}${className ? ` ${className}` : ''}`}>{children}</span>;
}

/**
 * Reference score rule: label, big display value and a thin track. The track
 * width is the numeric value (0–100).
 */
export function ScoreRule({
  label,
  value,
  tone = 'ink',
  display,
  description,
}: {
  label: string;
  value: number;
  tone?: 'ink' | 'support' | 'research' | 'warning';
  display?: string;
  description?: string;
}) {
  const width = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div className="score-rule">
      <div className="score-rule-top">
        <span>{label}</span>
        <b>{display ?? value}</b>
      </div>
      <div className={`score-rule-track score-${tone}`}>
        <i style={{ width: `${width}%` }} />
      </div>
      {description ? <small>{description}</small> : null}
    </div>
  );
}

export function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function fmtDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function pct(value: number | null | undefined, digits = 0): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '0%';
  return `${(n * 100).toFixed(digits)}%`;
}
