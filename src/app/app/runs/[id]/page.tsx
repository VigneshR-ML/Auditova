import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, ChevronRight, Lock, TriangleAlert } from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { getRunForUser } from '@/lib/repo';
import { buildRunPayload } from '@/lib/run-service';
import { getPlan } from '@/lib/plans';
import { ReportView } from '@/components/report/ReportView';
import { HearingProgress } from '@/components/app/HearingProgress';
import { ReportActions } from '@/components/app/ReportActions';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  try {
    const session = await getCurrentSession();
    if (!session) return { title: 'Hearing' };
    const run = await getRunForUser(id, session.user.id);
    return { title: run ? `${run.title} — Hearing v${run.version}` : 'Hearing' };
  } catch {
    return { title: 'Hearing' };
  }
}

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession();
  if (!session) redirect('/login');
  const { id } = await params;
  const run = await getRunForUser(id, session.user.id);
  if (!run) notFound();

  const payload = await buildRunPayload(run, session.user.id);
  const planName = getPlan(payload.entitlements.plan).name;

  // Active hearing → live progress view.
  if (run.status === 'queued' || run.status === 'running') {
    return <HearingProgress initial={payload} />;
  }

  // Failed or cancelled → terminal notice.
  if (run.status === 'failed' || run.status === 'cancelled') {
    return <HearingProgress initial={payload} />;
  }

  // Completed: the report should exist. If it somehow does not, say so plainly.
  if (!payload.report) {
    return (
      <div className="container-page max-w-3xl py-12">
        <div className="card p-6 sm:p-9">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-oxblood/[0.08] text-oxblood">
            <TriangleAlert className="h-5 w-5" aria-hidden />
          </span>
          <p className="docket mt-5 text-oxblood">Report unavailable</p>
          <h1 className="mt-1.5 text-[1.8rem] leading-tight">This hearing is marked complete, but its report could not be loaded.</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
            Nothing was charged twice. Open a fresh hearing from the case file, or contact support if this keeps
            happening.
          </p>
          <Link href={`/app/cases/${run.case_id}`} className="btn btn-primary mt-6">
            Back to case file
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container-page py-7 sm:py-10">
      <nav aria-label="Breadcrumb" className="no-print mb-5 flex flex-wrap items-center gap-1.5 text-sm text-ink-muted">
        <Link href="/app" className="hover:text-oxblood">
          Docket
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        <Link href={`/app/cases/${run.case_id}`} className="max-w-[240px] truncate hover:text-oxblood sm:max-w-xs">
          {run.title}
        </Link>
        <ChevronRight className="h-3.5 w-3.5" aria-hidden />
        <span className="font-medium text-ink">Hearing v{run.version}</span>
      </nav>

      <ReportView
        report={payload.report}
        evidence={payload.evidence}
        run={run}
        mode="owner"
        banner={
          <div className="no-print flex flex-col gap-2 rounded-[4px] border border-rule bg-parchment-light px-4 py-3 text-xs text-ink-muted sm:flex-row sm:items-center sm:justify-between">
            <span className="inline-flex items-start gap-2">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brass-dark" aria-hidden />
              <span>
                <strong className="font-semibold text-ink">Private owner view.</strong> Only you can see this hearing
                {payload.entitlements.share ? ' unless you create a read-only share link' : ''}. Sealed{' '}
                {run.completed_at ? new Date(run.completed_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : ''}.
              </span>
            </span>
            <span className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1">
              <Link href={`/app/cases/${run.case_id}`} className="inline-flex items-center gap-1 font-semibold text-oxblood hover:underline">
                <ArrowLeft className="h-3 w-3" aria-hidden /> Case file
              </Link>
              <Link href="/app" className="hover:text-ink">
                All cases
              </Link>
            </span>
          </div>
        }
        actions={
          <ReportActions
            runId={run.id}
            planName={planName}
            exportsAllowed={payload.entitlements.exports}
            shareAllowed={payload.entitlements.share}
            initialShareEnabled={run.share_enabled}
            initialShareUrl={payload.entitlements.share_url}
          />
        }
      />
    </div>
  );
}
