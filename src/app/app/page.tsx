import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowRight, Plus } from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { listCasesForUser } from '@/lib/repo';
import { getQuotaSnapshot } from '@/lib/usage';
import { summarizeCase } from '@/lib/case-service';
import { DocketList } from '@/components/app/DocketList';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your docket' };

export default async function DocketPage() {
  const session = await getCurrentSession();
  if (!session) redirect('/login');
  const [rows, quota] = await Promise.all([
    listCasesForUser(session.user.id, true),
    getQuotaSnapshot(session.user.id),
  ]);
  const all = rows.map((r) => summarizeCase(r.case, r.latest_run ?? null, r.latest_run?.report_summary ?? null));
  const active = all.filter((c) => !c.archived_at);
  const archived = all.filter((c) => c.archived_at);
  const reported = all.filter((c) => c.latest_run?.status === 'completed').length;
  const periodEnd = new Date(quota.periodEnd).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  return (
    <div className="app-page docket-page">
      <div className="app-page-header">
        <div>
          <span className="figure-label">THE DOCKET / PRIVATE CASES</span>
          <h1>Your evidence record.</h1>
          <p>
            Live cases, immutable reports, and hearings scoped to your account. Welcome back,{' '}
            {session.user.name.split(' ')[0] || 'counsel'}.
          </p>
        </div>
        <div className="page-header-actions">
          {!quota.canCreateCase && (
            <Link href="/app/billing" className="button button-secondary">
              Compare plans
            </Link>
          )}
          <Link href={quota.canCreateCase ? '/app/new' : '/app/billing'} className="button">
            {quota.canCreateCase ? (
              <>
                <Plus size={16} aria-hidden /> Open new case
              </>
            ) : (
              <>
                Add case slots <ArrowRight size={15} aria-hidden />
              </>
            )}
          </Link>
        </div>
      </div>

      <div className="docket-workbench">
        <aside className="docket-strip" aria-label="Docket summary">
          <span className="docket-summary-label">AT A GLANCE</span>
          <div>
            <span>OPEN CASES</span>
            <b>{active.length}</b>
          </div>
          <div>
            <span>REPORTED</span>
            <b>{reported}</b>
          </div>
          <div>
            <span>PLAN</span>
            <b>{quota.limits.name.toUpperCase()}</b>
          </div>
          <div>
            <span>AUDITS REMAINING</span>
            <b>
              {quota.auditsRemaining} <small>/ {quota.auditsLimit}</small>
            </b>
          </div>
          <Link href="/app/billing" className="button button-quiet">
            View usage <ArrowRight size={14} aria-hidden />
          </Link>
          <p className="docket-strip-note">
            {quota.activeCases} of {quota.maxActiveCases} case slots in use · resets {periodEnd}
            {quota.periodSource === 'billing' ? ' with billing' : ''}.
          </p>
        </aside>

        <div className="docket-register">
          {!quota.canRunAudit && (
            <p className="auth-notice docket-limit-note" role="status">
              {quota.plan === 'free' && quota.globalFreeRemaining === 0
                ? 'The free pilot capacity is full for this month. You can still file cases and join the waitlist — or upgrade for a full hearing.'
                : `You have used all ${quota.auditsLimit} audits in this period. You can still file cases and edit them — new hearings unlock when the period resets or you move up a plan.`}{' '}
              <Link href="/app/billing">See plans</Link>
            </p>
          )}
          <DocketList active={active} archived={archived} />
        </div>
      </div>
    </div>
  );
}
