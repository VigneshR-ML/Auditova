'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  UserRound,
  X,
} from 'lucide-react';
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
  { href: '/app', label: 'Docket', icon: LayoutDashboard, exact: true },
  { href: '/app/new', label: 'New case', icon: Plus, exact: false },
  { href: '/app/billing', label: 'Billing', icon: CreditCard, exact: false },
  { href: '/app/settings', label: 'Account', icon: UserRound, exact: false },
] as const;

const CRUMBS: Array<[RegExp, string]> = [
  [/^\/app\/new$/, 'NEW CASE'],
  [/^\/app\/cases\/[^/]+\/edit$/, 'CASE FILE / EDIT'],
  [/^\/app\/cases\/[^/]+$/, 'CASE FILE'],
  [/^\/app\/runs\/[^/]+$/, 'HEARING REPORT'],
  [/^\/app\/billing$/, 'BILLING'],
  [/^\/app\/settings$/, 'ACCOUNT'],
  [/^\/app\/?$/, 'DOCKET'],
];

function crumbFor(pathname: string): string {
  for (const [pattern, label] of CRUMBS) {
    if (pattern.test(pathname)) return label;
  }
  return 'DOCKET';
}

function initialsFor(name: string, email: string): string {
  const source = (name || email || 'A').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '';
  const second = parts.length >= 2 ? (parts[1]?.[0] ?? '') : '';
  if (first && second) return `${first}${second}`.toUpperCase();
  return source.slice(0, 2).toUpperCase();
}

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

  async function logout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // best effort — the cookie clear is server-side; still send the user home
    }
    router.push('/');
    router.refresh();
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      const shell = document.querySelector('.app-shell');
      shell?.classList.remove('nav-open');
      document.querySelectorAll<HTMLDetailsElement>('.workspace-account[open]').forEach((el) => {
        el.open = false;
      });
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const closeMenus = () => {
    document.querySelector('.app-shell')?.classList.remove('nav-open');
    document.querySelectorAll<HTMLDetailsElement>('.workspace-account[open]').forEach((el) => {
      el.open = false;
    });
  };

  const toggleSidebar = () => {
    document.querySelector('.app-shell')?.classList.toggle('nav-open');
  };

  const identity = user.name || user.email;
  const initials = initialsFor(user.name, user.email);

  return (
    <div className="app-shell">
      <div className="sidebar-overlay" onClick={closeMenus} aria-hidden />
      <aside className="app-sidebar">
        <div className="sidebar-top">
          <Link href="/app" className="app-logo" aria-label="Auditova docket" onClick={closeMenus}>
            <Logo />
          </Link>
          <button type="button" className="sidebar-close" onClick={closeMenus} aria-label="Close workspace navigation">
            <X size={18} />
          </button>
        </div>
        <nav className="workspace-navigation" id="workspace-navigation" aria-label="Application navigation">
          {NAV.map((item) => {
            const isActive = item.exact
              ? pathname === item.href
              : pathname === item.href || pathname.startsWith(item.href + '/');
            return (
              <Link
                key={item.href}
                href={item.href}
                className={isActive ? 'active' : undefined}
                aria-current={isActive ? 'page' : undefined}
                onClick={closeMenus}
              >
                <item.icon size={17} aria-hidden />
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="sidebar-bottom">
          <details className="workspace-account">
            <summary className="account-chip" aria-label={`Account menu for ${identity}`}>
              <span className="avatar" aria-hidden>
                {initials}
              </span>
              <div>
                <strong>{identity}</strong>
                <small>
                  {quota.planName.toUpperCase()} · {quota.auditsRemaining} OF {quota.auditsLimit} AUDITS LEFT
                </small>
              </div>
              <ChevronDown size={16} aria-hidden />
            </summary>
            <div className="workspace-account-panel">
              <span className="sidebar-label">YOUR WORKSPACE</span>
              <Link href="/app/billing" onClick={closeMenus}>
                <CreditCard size={16} aria-hidden /> Billing &amp; usage
              </Link>
              <Link href="/app/settings" onClick={closeMenus}>
                <UserRound size={16} aria-hidden /> Account &amp; security
              </Link>
              <Link href="/sample" onClick={closeMenus}>
                <LayoutDashboard size={16} aria-hidden /> Sample docket
              </Link>
              <div className="sidebar-bottom-actions">
                <button type="button" onClick={logout}>
                  <LogOut size={15} aria-hidden /> Sign out
                </button>
              </div>
            </div>
          </details>
        </div>
      </aside>
      <main className="app-main">
        <header className="app-topbar">
          <div className="app-crumb">
            <button
              type="button"
              className="app-menu-button"
              onClick={toggleSidebar}
              aria-label="Open workspace navigation"
              aria-controls="workspace-navigation"
            >
              <Menu size={19} aria-hidden />
            </button>
            <span>AUDITOVA</span>
            <ChevronRight size={13} aria-hidden />
            <strong>{crumbFor(pathname)}</strong>
          </div>
          <div className="topbar-actions">
            <Link href="/app/billing" className="usage-mini">
              <span>AUDITS LEFT</span>
              <b>
                {quota.auditsRemaining} / {quota.auditsLimit} · {quota.planName}
              </b>
            </Link>
          </div>
        </header>
        {children}
      </main>
    </div>
  );
}
