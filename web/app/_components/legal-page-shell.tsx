import Link from "next/link";
import type { ReactNode } from "react";
import { Logo } from "./auditova-ui";

export function LegalPageShell({
  eyebrow,
  title,
  summary,
  children,
}: {
  eyebrow: string;
  title: string;
  summary: string;
  children: ReactNode;
}) {
  return (
    <div className="auditova-root legal-root">
      <header className="legal-header">
        <div className="pc-shell">
          <Link href="/" aria-label="Auditova home">
            <Logo />
          </Link>
          <nav aria-label="Legal navigation">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/contact">Contact</Link>
          </nav>
        </div>
      </header>
      <main className="legal-main pc-shell">
        <header className="legal-intro">
          <span>{eyebrow}</span>
          <h1>{title}</h1>
          <p>{summary}</p>
        </header>
        <div className="legal-layout">
          <aside>
            <span>PUBLIC BETA</span>
            <p>
              Auditova is currently an early beta operated independently by an
              individual operator.
            </p>
            <a href="mailto:support@auditova.cloud">support@auditova.cloud</a>
          </aside>
          <article className="legal-document">{children}</article>
        </div>
      </main>
      <footer className="legal-footer">
        <div className="pc-shell">
          <small>&copy; 2026 Auditova. Evidence is not a guarantee.</small>
          <div>
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/contact">Contact</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
