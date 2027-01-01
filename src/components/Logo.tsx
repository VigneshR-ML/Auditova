import Link from 'next/link';
import { Scale } from 'lucide-react';

export function Logo({
  href = '/',
  tone = 'ink',
  compact = false,
}: {
  href?: string;
  tone?: 'ink' | 'light';
  compact?: boolean;
}) {
  const mark =
    tone === 'light'
      ? 'bg-parchment text-ink'
      : 'bg-ink text-parchment';
  return (
    <Link href={href} className="group inline-flex items-center gap-2.5" aria-label="Auditova home">
      <span className={`flex h-9 w-9 items-center justify-center rounded-[4px] ${mark} transition-transform group-hover:-rotate-3`}>
        <Scale className="h-[19px] w-[19px]" strokeWidth={2} aria-hidden />
      </span>
      <span className="flex flex-col leading-none">
        <span
          className={`font-display text-[20px] font-semibold tracking-[-0.01em] ${
            tone === 'light' ? 'text-parchment' : 'text-ink'
          }`}
        >
          Auditova
        </span>
        {!compact && (
          <span className={`docket-sm mt-1 ${tone === 'light' ? 'text-brass-light' : 'text-brass-dark'}`}>
            Evidence Courtroom
          </span>
        )}
      </span>
    </Link>
  );
}
