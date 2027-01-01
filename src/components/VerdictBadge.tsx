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
  const cls = [
    'verdict-badge',
    `verdict-${verdict.toLowerCase()}`,
    size === 'sm' ? 'verdict-small' : size === 'lg' ? 'verdict-large' : '',
    variant === 'solid' ? 'verdict-solid' : variant === 'stamp' ? 'verdict-stamp' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <span className={cls} aria-label={`Verdict: ${verdict}`}>
      {verdict}
    </span>
  );
}
