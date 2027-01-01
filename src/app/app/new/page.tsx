import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, ArrowRight, Gavel, Layers, Lock } from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { getQuotaSnapshot } from '@/lib/usage';
import { listCasesForUser } from '@/lib/repo';
import { CaseForm } from '@/components/app/CaseForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'File a new idea' };

export default async function NewCasePage() {
  const session = await getCurrentSession();
  if (!session) redirect('/login');
  const [quota, rows] = await Promise.all([
    getQuotaSnapshot(session.user.id),
    listCasesForUser(session.user.id, false),
  ]);

  if (!quota.canCreateCase) {
    const active = rows.slice(0, quota.maxActiveCases + 2);
    return (
      <div className="container-page max-w-3xl py-10 sm:py-14">
        <Link href="/app" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-oxblood">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to docket
        </Link>
        <div className="card mt-6 p-6 sm:p-9">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brass/[0.12] text-brass-dark">
            <Lock className="h-5 w-5" aria-hidden />
          </span>
          <p className="docket mt-5 text-brass-dark">Case limit reached</p>
          <h1 className="mt-1.5 text-[1.8rem] leading-tight sm:text-[2.1rem]">
            Your {quota.limits.name} plan holds {quota.maxActiveCases} active case
            {quota.maxActiveCases === 1 ? '' : 's'} at a time.
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
            You currently have {quota.activeCases} active. Archive a case you are done with to free a slot — its
            hearings and sealed verdicts stay on record and can be restored at any time — or move up a plan for more
            room.
          </p>

          {active.length > 0 && (
            <ul className="mt-6 space-y-2">
              {active.map((r) => (
                <li key={r.case.id}>
                  <Link
                    href={`/app/cases/${r.case.id}`}
                    className="card-flat flex items-center justify-between gap-4 px-4 py-3 transition-colors hover:border-brass"
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-semibold text-ink">{r.case.title}</span>
                      <span className="block truncate text-xs text-ink-muted">{r.case.one_liner}</span>
                    </span>
                    <span className="shrink-0 text-xs font-semibold text-oxblood">Open case file →</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}

          <div className="mt-7 flex flex-wrap gap-3 border-t border-rule pt-6">
            <Link href="/app/billing" className="btn btn-primary">
              <Layers className="h-4 w-4" aria-hidden /> Compare plans
            </Link>
            <Link href="/app" className="btn btn-outline">
              Back to docket
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container-page max-w-3xl py-8 sm:py-11">
      <Link href="/app" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-oxblood">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to docket
      </Link>

      <div className="mt-5">
        <p className="docket text-brass-dark">New filing</p>
        <h1 className="mt-1.5 text-[2rem] leading-tight sm:text-[2.4rem]">Put an idea on the stand.</h1>
        <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-ink-soft">
          The more concrete the filing, the sharper the searches. Once filed, Auditova pulls live public evidence,
          scores 14 weighted dimensions, runs the adversarial hearing and hands down a cited verdict.
        </p>
      </div>

      <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[4px] border border-rule bg-parchment-light/70 px-4 py-3 text-xs text-ink-muted">
        <span className="inline-flex items-center gap-1.5">
          <Gavel className="h-3.5 w-3.5 text-brass-dark" aria-hidden />
          <span>
            <span className="font-semibold text-ink">{quota.auditsRemaining}</span> of {quota.auditsLimit} audits left
            this period
          </span>
        </span>
        <span aria-hidden className="hidden h-3 w-px bg-rule sm:block" />
        <span>
          <span className="font-semibold text-ink">{quota.maxActiveCases - quota.activeCases}</span> active case slot
          {quota.maxActiveCases - quota.activeCases === 1 ? '' : 's'} free
        </span>
        <span aria-hidden className="hidden h-3 w-px bg-rule sm:block" />
        <span>Up to {quota.limits.maxLinks} links</span>
        <Link href="/app/billing" className="ml-auto inline-flex items-center gap-1 font-semibold text-oxblood hover:underline">
          {quota.limits.name} plan <ArrowRight className="h-3 w-3" aria-hidden />
        </Link>
      </div>

      <div className="mt-6">
        <CaseForm
          mode="create"
          maxLinks={quota.limits.maxLinks}
          notesLimit={quota.limits.notesLimit}
          canRunAudit={quota.canRunAudit}
          auditsRemaining={quota.auditsRemaining}
        />
      </div>
    </div>
  );
}
