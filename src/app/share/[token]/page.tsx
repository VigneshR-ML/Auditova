import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { Metadata } from 'next';
import { ArrowRight, Eye } from 'lucide-react';
import { Logo } from '@/components/Logo';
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
    <div className="flex min-h-screen flex-col">
      <header className="no-print border-b border-rule bg-parchment-light/90">
        <div className="container-page flex h-16 items-center justify-between gap-4">
          <Logo />
          <div className="flex items-center gap-3">
            <span className="pill hidden border-forest/25 bg-forest/[0.06] text-forest sm:inline-flex">
              <Eye className="h-3 w-3" aria-hidden /> Read-only shared report
            </span>
            <Link href="/signup" className="btn btn-primary btn-sm">
              Put your idea on trial <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          </div>
        </div>
      </header>

      <main id="main" className="container-page flex-1 py-7 sm:py-10">
        <ReportView
          report={shared.report}
          evidence={shared.evidence}
          run={shared.run}
          mode="public"
          banner={
            <div className="no-print flex flex-col gap-2 rounded-[4px] border border-rule bg-parchment-light px-4 py-3 text-xs leading-relaxed text-ink-muted sm:flex-row sm:items-center sm:justify-between">
              <span className="inline-flex items-start gap-2">
                <Eye className="mt-0.5 h-3.5 w-3.5 shrink-0 text-forest" aria-hidden />
                <span>
                  <strong className="font-semibold text-ink">Shared read-only by the report owner.</strong> The owner can
                  turn this link off at any time. Nothing on this page identifies you or the owner.
                </span>
              </span>
              <Link href="/sample" className="shrink-0 font-semibold text-oxblood hover:underline">
                Read another sample docket →
              </Link>
            </div>
          }
        />
      </main>

      <footer className="no-print mt-12 border-t border-rule bg-parchment-light">
        <div className="container-page flex flex-col gap-3 py-6 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            Auditova · Every verdict cited. Every citation verified. · Decision support from public evidence — not
            investment, legal or financial advice.
          </p>
          <Link href="/" className="font-semibold text-oxblood hover:underline">
            What is Auditova?
          </Link>
        </div>
      </footer>
    </div>
  );
}
