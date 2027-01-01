import Link from 'next/link';

export function Logo({
  href,
  inverse = false,
  tone: _tone,
  compact: _compact,
}: {
  href?: string;
  inverse?: boolean;
  /** @deprecated retained so older call sites keep compiling */
  tone?: 'ink' | 'light';
  /** @deprecated retained so older call sites keep compiling */
  compact?: boolean;
}) {
  const mark = (
    <span className={inverse ? 'logo logo-inverse' : 'logo'}>
      <svg className="auditova-brand-mark" viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
        <rect x="1" y="1" width="22" height="22" fill="none" stroke="currentColor" />
        <path d="M5 5h5v5H5zm9 9h5v5h-5z" />
        <path d="M14 5h5v5h-5zM5 14h5v5H5z" opacity=".35" />
      </svg>
      <span>Auditova</span>
    </span>
  );
  if (href) {
    return (
      <Link href={href} aria-label="Auditova home">
        {mark}
      </Link>
    );
  }
  return mark;
}
