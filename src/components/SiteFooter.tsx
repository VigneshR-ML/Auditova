import Link from 'next/link';
import { Logo } from './Logo';

export function SiteFooter() {
  return (
    <footer className="public-footer no-print">
      <div className="pc-shell">
        <div className="public-footer-brand">
          <Logo />
          <p>Evidence before investment.</p>
        </div>
        <div className="footer-links">
          <Link href="/how-it-works">Methodology</Link>
          <Link href="/how-it-works#sources">Source status</Link>
          <Link href="/pricing">Pricing</Link>
          <Link href="/sample">Sample docket</Link>
          <Link href="/privacy">Privacy</Link>
          <Link href="/terms">Terms</Link>
          <Link href="/contact">Contact</Link>
        </div>
        <small>© {new Date().getFullYear()} Auditova. Decision support from public evidence — not investment, legal or financial advice.</small>
      </div>
    </footer>
  );
}
