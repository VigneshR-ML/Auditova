import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { Lock } from 'lucide-react';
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

  // Active, failed or cancelled hearing → live progress / terminal notice.
  if (run.status !== 'completed') {
    return <HearingProgress initial={payload} />;
  }

  // Completed: the report should exist. If it somehow does not, say so plainly.
  if (!payload.report) {
    return (
      <div className="app-page">
        <div className="app-page-header">
          <div>
            <span className="figure-label">HEARING / REPORT MISSING</span>
            <h1>The report could not be loaded.</h1>
            <p>
              This hearing is marked complete, but its sealed report could not be found. Nothing was charged twice —
              open a fresh hearing from the case file, or contact support if this keeps happening.
            </p>
          </div>
          <div className="page-header-actions">
            <Link href={`/app/cases/${run.case_id}`} className="button">
              Back to case file
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const sealedAt = run.completed_at
    ? new Date(run.completed_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
    : '';

  return (
    <ReportView
      report={payload.report}
      evidence={payload.evidence}
      run={run}
      mode="owner"
      banner={
        <p className="auth-notice report-banner no-print" role="status">
          <Lock size={13} aria-hidden />{' '}
          <span>
            <strong>Private owner view.</strong> Only you can see this hearing
            {payload.entitlements.share ? ' unless you create a read-only share link' : ''}.{' '}
            {sealedAt ? `Sealed ${sealedAt}. ` : ''}
            <Link href={`/app/cases/${run.case_id}`}>Case file</Link> · <Link href="/app">All cases</Link>
          </span>
        </p>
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
  );
}
