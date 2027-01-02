import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Lock } from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { getQuotaSnapshot } from '@/lib/usage';
import { listCasesForUser } from '@/lib/repo';
import { CaseForm } from '@/components/app/CaseForm';
import { GrillWorkbench } from '@/components/app/GrillWorkbench';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Open a new case' };

const ManualSteps = () => (
  <div className="case-steps" aria-label="Filing progress">
    <span className="current">
      <b>01</b> THE PITCH
    </span>
    <i />
    <span>
      <b>02</b> RESEARCH BOUNDARY
    </span>
    <i />
    <span>
      <b>03</b> FILE &amp; OPEN HEARING
    </span>
  </div>
);

export default async function NewCasePage({
  searchParams,
}: {
  searchParams: Promise<{ manual?: string; session?: string; fresh?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) redirect('/login');
  const { manual, session: sessionParam, fresh } = await searchParams;
  const [quota, rows] = await Promise.all([
    getQuotaSnapshot(session.user.id),
    listCasesForUser(session.user.id, false),
  ]);

  if (!quota.canCreateCase) {
    const active = rows.slice(0, quota.maxActiveCases + 2);
    return (
      <div className="app-page new-case-page">
        <div className="app-page-header">
          <div>
            <span className="figure-label">OPEN NEW CASE / CASE LIMIT</span>
            <h1>All case slots are in use.</h1>
            <p>
              Your {quota.limits.name} plan holds {quota.maxActiveCases} active case
              {quota.maxActiveCases === 1 ? '' : 's'} at a time and you currently have {quota.activeCases} active.
              Archive a case you are done with to free a slot — its hearings and sealed verdicts stay on record and can
              be restored at any time — or move up a plan for more room.
            </p>
          </div>
          <div className="page-header-actions">
            <Link href="/app/billing" className="button">
              Compare plans
            </Link>
            <Link href="/app" className="button button-secondary">
              Back to docket
            </Link>
          </div>
        </div>

        <section className="record-register" aria-label="Active cases holding a slot">
          <div className="record-register-heading">
            <h2>
              <Lock size={16} aria-hidden /> Cases holding your slots
            </h2>
            <span>
              {quota.activeCases} of {quota.maxActiveCases} active
            </span>
          </div>
          {active.length > 0 ? (
            <div className="grill-case-list">
              {active.map((r) => (
                <Link key={r.case.id} href={`/app/cases/${r.case.id}`} className="grill-case-link">
                  <span>
                    <strong>{r.case.title}</strong>
                    <small>{r.case.one_liner}</small>
                  </span>
                  <span>Open case file →</span>
                </Link>
              ))}
            </div>
          ) : (
            <p className="section-intro">No active case rows were found.</p>
          )}
        </section>
      </div>
    );
  }

  const grillQuota = {
    planName: quota.limits.name,
    auditsRemaining: quota.auditsRemaining,
    auditsLimit: quota.auditsLimit,
    canRunAudit: quota.canRunAudit,
    maxActiveCases: quota.maxActiveCases,
    activeCases: quota.activeCases,
    maxLinks: quota.limits.maxLinks,
  };

  if (manual === '1') {
    return (
      <div className="app-page new-case-page">
        <div className="app-page-header">
          <div>
            <span className="figure-label">OPEN NEW CASE / MANUAL FILING</span>
            <h1>File the case directly.</h1>
            <p>
              Skip the founder grill and write the filing by hand. The hearing still gathers public evidence, scores 14
              weighted dimensions and hands down a cited verdict — but the Validated Idea Brief will be compiled from
              this form instead of a grilling session.
            </p>
          </div>
          <div className="page-header-actions">
            <Link href="/app/new" className="button button-secondary">
              Use the founder grill instead
            </Link>
          </div>
        </div>
        <ManualSteps />
        <CaseForm
          mode="create"
          maxLinks={quota.limits.maxLinks}
          notesLimit={quota.limits.notesLimit}
          canRunAudit={quota.canRunAudit}
          auditsRemaining={quota.auditsRemaining}
        />
      </div>
    );
  }

  return (
    <GrillWorkbench
      quota={grillQuota}
      initialSessionId={typeof sessionParam === 'string' && sessionParam.length > 0 ? sessionParam : undefined}
      startFresh={fresh === '1'}
    />
  );
}
