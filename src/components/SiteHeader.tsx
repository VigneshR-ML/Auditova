import Link from 'next/link';
import { Logo } from './Logo';

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-rule/80 bg-parchment/90 backdrop-blur-sm no-print">
      <div className="container-page flex h-16 items-center justify-between gap-4">
        <Logo />
        <nav className="hidden items-center gap-7 text-sm font-medium text-ink-soft md:flex" aria-label="Primary">
          <Link href="/how-it-works" className="transition-colors hover:text-oxblood">
            How it works
          </Link>
          <Link href="/sample" className="transition-colors hover:text-oxblood">
            Sample docket
          </Link>
          <Link href="/pricing" className="transition-colors hover:text-oxblood">
            Pricing
          </Link>
        </nav>
        <div className="flex items-center gap-2 sm:gap-3">
          <Link href="/login" className="btn btn-ghost btn-sm">
            Sign in
          </Link>
          <Link href="/signup" className="btn btn-primary btn-sm">
            File an idea
          </Link>
        </div>
      </div>
    </header>
  );
}
