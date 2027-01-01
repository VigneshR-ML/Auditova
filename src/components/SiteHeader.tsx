'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowUpRight, Menu } from 'lucide-react';
import { Logo } from './Logo';

const LINKS = [
  { href: '/', label: 'Product' },
  { href: '/how-it-works', label: 'Methodology' },
  { href: '/how-it-works#sources', label: 'Sources' },
  { href: '/sample', label: 'Court Records' },
  { href: '/pricing', label: 'Pricing' },
] as const;

export function SiteHeader() {
  const [open, setOpen] = useState(false);

  return (
    <header
      className="public-header"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false);
          event.currentTarget.querySelector<HTMLButtonElement>('.mobile-menu')?.focus();
        }
      }}
    >
      <div className="pc-shell">
        <Link href="/" className="public-logo" aria-label="Auditova home" onClick={() => setOpen(false)}>
          <Logo />
        </Link>
        <button
          type="button"
          className="mobile-menu"
          onClick={() => setOpen((v) => !v)}
          aria-controls="public-navigation"
          aria-expanded={open}
          aria-label={open ? 'Close public navigation' : 'Open public navigation'}
        >
          <Menu size={20} aria-hidden />
        </button>
        <nav
          id="public-navigation"
          className={open ? 'public-nav public-nav-open' : 'public-nav'}
          aria-label="Public navigation"
          onClick={() => setOpen(false)}
        >
          {LINKS.map((link) => (
            <Link key={link.href} href={link.href}>
              {link.label}
            </Link>
          ))}
          <Link className="mobile-sign-in" href="/login">
            Sign in
          </Link>
        </nav>
        <div className="public-actions">
          <Link href="/login" className="button button-quiet">
            Sign in
          </Link>
          <Link href="/signup" className="button">
            Open a case <ArrowUpRight size={15} aria-hidden />
          </Link>
        </div>
      </div>
    </header>
  );
}
