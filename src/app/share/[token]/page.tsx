import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowRight, Eye } from 'lucide-react';
import { Logo } from '@/components/Logo';
import { SiteFooter } from '@/components/SiteFooter';
import { ReportView } from '@/components/report/ReportView';
import { getSharedRunByToken } from '@/lib/repo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  const shared = await getSharedRunByToken(token);
  if (!shared) return { title: 'Shared report not found', robots: { index: false, follow: false } };
  return {
    title: `${shared.report.report.case.title} — ${shared.report.verdict} ${shared.report.score.toFixed(1)}`,
    description: `A sealed Auditova report shared read-only: ${shared.report.summary.slice(0, 180)}`,
    robots: { index: false, follow: false },
  };
}

export default async function SharedReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const shared = await getSharedRunByToken(token);
  if (!shared) notFound();

  return (
    <>
      <header className="public-header share-header no-print">
        <div className="pc-shell">
          <Link href="/" className="public-logo" aria-label="Auditova home">
            <Logo />
          </Link>
          <span className="mark mark-support">
            <Eye size={12} aria-hidden /> Read-only shared report
          </span>
          <div className="public-actions">
            <Link href="/signup" className="button">
              Put your idea on trial <ArrowRight size={15} aria-hidden />
            </Link>
          </div>
        </div>
      </header>

      <main className="pc-shell share-main">
        <p className="auth-notice share-banner" role="status">
          <Eye size={13} aria-hidden />{' '}
          <span>
            <strong>Shared read-only by the report owner.</strong> The owner can turn this link off at any time.
            Nothing on this page identifies you or the owner.{' '}
            <Link href="/sample">Read another sample docket →</Link>
          </span>
        </p>
        <ReportView report={shared.report} evidence={shared.evidence} run={shared.run} mode="public" />
      </main>

      <SiteFooter />
    </>
  );
}
