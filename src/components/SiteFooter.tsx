import Link from 'next/link';
import { Logo } from './Logo';

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-rule bg-parchment-light no-print">
      <div className="container-page grid gap-10 py-14 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
        <div className="max-w-sm">
          <Logo />
          <p className="mt-4 text-sm leading-relaxed text-ink-muted">
            An evidence courtroom for startup ideas. Live public evidence, a 14-dimension scorecard, adversarial
            debate, and a citation-faithfulness guard that caps what the evidence cannot support.
          </p>
          <p className="docket-sm mt-5 text-brass-dark">Every verdict cited. Every citation verified.</p>
        </div>
        <div>
          <p className="docket text-ink-muted">Product</p>
          <ul className="mt-3 space-y-2 text-sm text-ink-soft">
            <li><Link className="hover:text-oxblood" href="/how-it-works">How it works</Link></li>
            <li><Link className="hover:text-oxblood" href="/sample">Sample docket</Link></li>
            <li><Link className="hover:text-oxblood" href="/pricing">Pricing</Link></li>
            <li><Link className="hover:text-oxblood" href="/signup">File an idea</Link></li>
          </ul>
        </div>
        <div>
          <p className="docket text-ink-muted">Account</p>
          <ul className="mt-3 space-y-2 text-sm text-ink-soft">
            <li><Link className="hover:text-oxblood" href="/login">Sign in</Link></li>
            <li><Link className="hover:text-oxblood" href="/app">Your docket</Link></li>
            <li><Link className="hover:text-oxblood" href="/app/billing">Billing</Link></li>
            <li><Link className="hover:text-oxblood" href="/app/settings">Settings</Link></li>
          </ul>
        </div>
        <div>
          <p className="docket text-ink-muted">Legal</p>
          <ul className="mt-3 space-y-2 text-sm text-ink-soft">
            <li><Link className="hover:text-oxblood" href="/privacy">Privacy policy</Link></li>
            <li><Link className="hover:text-oxblood" href="/terms">Terms of service</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-rule">
        <div className="container-page flex flex-col gap-2 py-5 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between">
          <p>© {new Date().getFullYear()} Auditova. Decision support from public evidence — not investment, legal or financial advice.</p>
          <p className="mono">auditova · evidence-envelope/v1</p>
        </div>
      </div>
    </footer>
  );
}
