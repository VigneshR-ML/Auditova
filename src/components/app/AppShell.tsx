'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import { FilePlus2, Gavel, LayoutList, LogOut, Receipt, Settings } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { apiFetch } from '@/lib/client';

export interface ShellQuota {
  plan: string;
  planName: string;
  auditsUsed: number;
  auditsLimit: number;
  auditsRemaining: number;
}

const NAV = [
  { href: '/app', label: 'Docket', icon: LayoutList, exact: true },
  { href: '/app/new', label: 'New case', icon: FilePlus2, exact: false },
  { href: '/app/billing', label: 'Billing', icon: Receipt, exact: false },
  { href: '/app/settings', label: 'Settings', icon: Settings, exact: false },
] as const;

export function AppShell({
  user,
  quota,
  children,
}: {
  user: { name: string; email: string };
  quota: ShellQuota;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  async function logout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // best effort — the cookie clear is server-side; still send the user home
    }
    router.push('/');
    router.refresh();
  }

  const planTone =
    quota.plan === 'ultra'
      ? 'border-brass/50 bg-brass/[0.12] text-brass-dark'
      : quota.plan === 'pro'
        ? 'border-forest/30 bg-forest/[0.08] text-forest'
        : 'border-rule bg-parchment text-ink-muted';

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-40 border-b border-rule bg-parchment-light/95 backdrop-blur-sm no-print">
        <div className="container-page flex h-16 items-center gap-4">
          <Logo href="/app" compact />

          <nav aria-label="App sections" className="hidden items-center gap-1 md:flex">
            {NAV.map((item) => {
              const isActive = item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(item.href + '/');
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`inline-flex items-center gap-2 rounded-[3px] px-3 py-2 text-sm font-medium transition-colors ${
                    isActive ? 'bg-ink/[0.06] text-oxblood' : 'text-ink-soft hover:bg-ink/[0.04] hover:text-ink'
                  }`}
                >
                  <item.icon className="h-4 w-4" aria-hidden />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <div className="hidden items-center gap-2.5 sm:flex">
              <span className={`pill border uppercase tracking-[0.1em] ${planTone}`}>{quota.planName}</span>
              <span className="text-xs text-ink-muted">
                <span className="mono font-semibold text-ink">{quota.auditsRemaining}</span> of {quota.auditsLimit} audits left
              </span>
            </div>
            <span className="hidden h-6 w-px bg-rule sm:block" aria-hidden />
            <span className="hidden max-w-[140px] truncate text-sm font-medium text-ink lg:block" title={user.email}>
              {user.name || user.email}
            </span>
            <button
              type="button"
              onClick={logout}
              disabled={loggingOut}
              className="btn btn-ghost btn-sm"
              aria-label="Sign out"
              title="Sign out"
            >
              <LogOut className="h-4 w-4" aria-hidden />
              <span className="hidden sm:inline">{loggingOut ? 'Signing out…' : 'Sign out'}</span>
            </button>
          </div>
        </div>

        {/* Mobile navigation row */}
        <nav aria-label="App sections (mobile)" className="border-t border-rule/70 md:hidden">
          <div className="container-page flex items-center gap-1 overflow-x-auto py-1.5">
            {NAV.map((item) => {
              const isActive = item.href === '/app' ? pathname === '/app' : pathname === item.href || pathname.startsWith(item.href + '/');
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? 'page' : undefined}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-[3px] px-2.5 py-1.5 text-[13px] font-medium ${
                    isActive ? 'bg-ink/[0.06] text-oxblood' : 'text-ink-soft'
                  }`}
                >
                  <item.icon className="h-3.5 w-3.5" aria-hidden />
                  {item.label}
                </Link>
              );
            })}
            <span className="ml-auto shrink-0 pl-2 text-[11px] text-ink-muted">
              <span className="mono font-semibold text-ink">{quota.auditsRemaining}</span>/{quota.auditsLimit} audits
            </span>
          </div>
        </nav>
      </header>

      <main id="main" className="flex-1">
        {children}
      </main>

      <footer className="mt-16 border-t border-rule bg-parchment-light no-print">
        <div className="container-page flex flex-col gap-2 py-5 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between">
          <span className="inline-flex items-center gap-2">
            <Gavel className="h-3.5 w-3.5 text-brass-dark" aria-hidden />
            Auditova · Every verdict cited. Every citation verified.
          </span>
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <Link href="/sample" className="hover:text-oxblood">Sample docket</Link>
            <Link href="/how-it-works" className="hover:text-oxblood">How it works</Link>
            <Link href="/pricing" className="hover:text-oxblood">Pricing</Link>
            <Link href="/privacy" className="hover:text-oxblood">Privacy</Link>
            <Link href="/terms" className="hover:text-oxblood">Terms</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
