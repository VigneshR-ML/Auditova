import type { Verdict } from '@/lib/types';

export const VERDICT_UI: Record<
  Verdict,
  {
    label: string;
    text: string;
    soft: string;
    border: string;
    solid: string;
    bar: string;
    hex: string;
    range: string;
  }
> = {
  BUILD: {
    label: 'Build',
    text: 'text-forest',
    soft: 'bg-forest/[0.07]',
    border: 'border-forest/25',
    solid: 'bg-forest text-parchment-light',
    bar: 'bg-forest',
    hex: '#1e3a2f',
    range: '68–100',
  },
  PIVOT: {
    label: 'Pivot',
    text: 'text-brass-dark',
    soft: 'bg-brass/[0.09]',
    border: 'border-brass/35',
    solid: 'bg-brass-dark text-parchment-light',
    bar: 'bg-brass',
    hex: '#a87b2f',
    range: '45–67.9',
  },
  KILL: {
    label: 'Kill',
    text: 'text-oxblood',
    soft: 'bg-oxblood/[0.06]',
    border: 'border-oxblood/25',
    solid: 'bg-oxblood text-parchment-light',
    bar: 'bg-oxblood',
    hex: '#8a1c1c',
    range: '0–44.9',
  },
};

export function VerdictBadge({
  verdict,
  size = 'md',
  variant = 'soft',
}: {
  verdict: Verdict;
  size?: 'sm' | 'md' | 'lg';
  variant?: 'soft' | 'solid' | 'stamp';
}) {
  const ui = VERDICT_UI[verdict];
  if (variant === 'stamp') {
    const sizeCls = size === 'lg' ? 'text-2xl px-5 py-2.5' : size === 'sm' ? 'text-xs px-2 py-1' : 'text-base px-3.5 py-1.5';
    return (
      <span className={`stamp ${ui.text} ${sizeCls}`} aria-label={`Verdict: ${ui.label}`}>
        {verdict}
      </span>
    );
  }
  if (variant === 'solid') {
    const sizeCls = size === 'lg' ? 'px-4 py-1.5 text-sm' : size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs';
    return (
      <span
        className={`inline-flex items-center rounded-[3px] font-mono font-semibold uppercase tracking-[0.14em] ${ui.solid} ${sizeCls}`}
      >
        {verdict}
      </span>
    );
  }
  const sizeCls = size === 'lg' ? 'px-3.5 py-1 text-sm' : size === 'sm' ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs';
  return (
    <span
      className={`inline-flex items-center rounded-[3px] border font-mono font-semibold uppercase tracking-[0.14em] ${ui.text} ${ui.soft} ${ui.border} ${sizeCls}`}
    >
      {verdict}
    </span>
  );
}
