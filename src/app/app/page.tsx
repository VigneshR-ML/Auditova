import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  Archive,
  ArrowRight,
  ChevronRight,
  Clock,
  FilePlus2,
  Gavel,
  Inbox,
  LoaderCircle,
  Scale,
  TriangleAlert,
} from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { listCasesForUser } from '@/lib/repo';
import { getQuotaSnapshot } from '@/lib/usage';
import { summarizeCase, type CaseSummary } from '@/lib/case-service';
import { VerdictBadge } from '@/components/VerdictBadge';
import { fmtDate } from '@/components/report/Section';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Your docket' };

function RunChip({ run }: { run: CaseSummary['latest_run'] }) {
  if (!run) return <span className="pill text-ink-muted">Not yet heard</span>;
  if (run.status === 'queued' || run.status === 'running') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-brass/40 bg-brass/[0.10] px-2.5 py-1 text-xs font-semibold text-brass-dark">
        <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
        In hearing · {Math.round(run.progress)}%
      </span>
    );
  }
  if (run.status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-oxblood/30 bg-oxblood/[0.07] px-2.5 py-1 text-xs font-semibold text-oxblood">
        <TriangleAlert className="h-3 w-3" aria-hidden /> Hearing failed
      </span>
    );
  }
  if (run.status === 'cancelled') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-ink/[0.03] px-2.5 py-1 text-xs font-semibold text-ink-muted">
        Cancelled
      </span>
    );
  }
  if (!run.verdict) return <span className="pill text-ink-muted">Sealed</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <VerdictBadge verdict={run.verdict} size="sm" />
      {run.score !== null && (
        <span className="mono text-xs font-semibold text-ink">{run.score.toFixed(1)}</span>
      )}
    </span>
  );
}

function CaseRow({ c }: { c: CaseSummary }) {
  const run = c.latest_run;
  return (
    <li>
      <div className="card group flex flex-col gap-4 p-5 transition-shadow hover:shadow-lift sm:flex-row sm:items-center sm:gap-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <RunChip run={run} />
            {run && (
              <span className="docket-sm text-ink-muted">
                {run.status === 'completed' ? `Hearing v${run.version}` : `Version ${run.version}`}
              </span>
            )}
            {c.archived_at && (
              <span className="pill border-brass/40 bg-brass/[0.08] text-brass-dark">Archived</span>
            )}
          </div>
          <h3 className="mt-2.5 truncate text-[1.2rem] leading-snug">
            <Link href={`/app/cases/${c.id}`} className="hover:text-oxblood">
              {c.title}
            </Link>
          </h3>
          <p className="mt-1 line-clamp-2 text-sm leading-relaxed text-ink-muted">{c.one_liner}</p>
          <p className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" aria-hidden /> Updated {fmtDate(c.updated_at)}
            </span>
            <span aria-hidden>·</span>
            <span>Customer: {c.customer}</span>
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {run && run.status === 'completed' && (
            <Link href={`/app/runs/${run.id}`} className="btn btn-primary btn-sm">
              Read verdict <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          )}
          <Link href={`/app/cases/${c.id}`} className="btn btn-outline btn-sm">
            Case file
          </Link>
        </div>
      </div>
    </li>
  );
}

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
  const usedPct = quota.auditsLimit > 0 ? Math.min(100, Math.round((quota.auditsUsed / quota.auditsLimit) * 100)) : 0;
  const periodEnd = new Date(quota.periodEnd).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

  return (
    <div className="container-page py-8 sm:py-11">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="docket text-brass-dark">Your docket</p>
          <h1 className="mt-1.5 text-[2rem] leading-tight sm:text-[2.5rem]">
            Good {new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'},{' '}
            {session.user.name.split(' ')[0] || 'counsel'}.
          </h1>
          <p className="mt-2 max-w-xl text-[15px] leading-relaxed text-ink-soft">
            Every case on your docket holds its filings, hearings and sealed verdicts. Open a new hearing to test
            another idea against live public evidence.
          </p>
        </div>
        {quota.canCreateCase ? (
          <Link href="/app/new" className="btn btn-primary shrink-0">
            <FilePlus2 className="h-4 w-4" aria-hidden /> File a new idea
          </Link>
        ) : (
          <Link href="/app/billing" className="btn btn-primary shrink-0">
            Upgrade to add more cases <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        )}
      </div>

      {/* Usage strip */}
      <section aria-label="Plan usage" className="mt-8 grid gap-4 md:grid-cols-3">
        <div className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="docket text-ink-muted">Audits this period</p>
            <span className="pill border-forest/25 bg-forest/[0.06] uppercase tracking-[0.1em] text-forest">
              {quota.limits.name} plan
            </span>
          </div>
          <p className="mt-3 font-display text-3xl font-semibold leading-none">
            {quota.auditsRemaining}
            <span className="ml-1.5 font-sans text-sm font-normal text-ink-muted">
              of {quota.auditsLimit} remaining
            </span>
          </p>
          <div className="bar-track mt-4" role="presentation">
            <div
              className={`h-full rounded-full ${usedPct >= 100 ? 'bg-oxblood' : 'bg-brass'}`}
              style={{ width: `${Math.max(2, usedPct)}%` }}
            />
          </div>
          <p className="hint mt-2.5">
            {quota.auditsUsed} used · Resets {periodEnd}
            {quota.periodSource === 'billing' ? ' with your billing period' : ''}.
          </p>
        </div>

        <div className="card p-5">
          <p className="docket text-ink-muted">Active cases</p>
          <p className="mt-3 font-display text-3xl font-semibold leading-none">
            {quota.activeCases}
            <span className="ml-1.5 font-sans text-sm font-normal text-ink-muted">
              of {quota.maxActiveCases} allowed
            </span>
          </p>
          <div className="bar-track mt-4" role="presentation">
            <div
              className="h-full rounded-full bg-forest"
              style={{ width: `${Math.min(100, Math.max(2, Math.round((quota.activeCases / Math.max(1, quota.maxActiveCases)) * 100)))}%` }}
            />
          </div>
          <p className="hint mt-2.5">
            Archive a case to free a slot. Archived cases keep every report and can be restored.
          </p>
        </div>

        <div className="card p-5">
          <p className="docket text-ink-muted">Plan &amp; exports</p>
          <p className="mt-3 font-display text-2xl font-semibold leading-tight">{quota.limits.name}</p>
          <p className="hint mt-1.5">{quota.limits.tagline}</p>
          <ul className="mt-3 space-y-1 text-xs text-ink-soft">
            <li className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${quota.limits.exports ? 'bg-forest' : 'bg-ink/25'}`} aria-hidden />
              {quota.limits.exports ? 'Evidence Envelope & CSV exports' : 'Exports (Pro & Ultra)'}
            </li>
            <li className="flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${quota.limits.shareLinks ? 'bg-forest' : 'bg-ink/25'}`} aria-hidden />
              {quota.limits.shareLinks ? 'Read-only share links' : 'Share links (Pro & Ultra)'}
            </li>
            <li className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-forest" aria-hidden />
              {quota.limits.debateRounds} cross-examination round{quota.limits.debateRounds === 1 ? '' : 's'} per hearing
            </li>
          </ul>
          <Link href="/app/billing" className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-oxblood hover:underline">
            {quota.plan === 'free' ? 'Compare plans' : 'Manage billing'} <ChevronRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
      </section>

      {!quota.canRunAudit && (
        <div className="mt-6 flex flex-col gap-3 rounded-[4px] border border-brass/40 bg-brass/[0.08] p-4 text-sm text-ink-soft sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2.5">
            <Scale className="mt-0.5 h-4 w-4 shrink-0 text-brass-dark" aria-hidden />
            <span>
              You have used all {quota.auditsLimit} audits in this period. You can still file cases and edit them — new
              hearings unlock when the period resets or you move up a plan.
            </span>
          </p>
          <Link href="/app/billing" className="btn btn-dark btn-sm shrink-0">
            See plans
          </Link>
        </div>
      )}

      {/* Active cases */}
      <section className="mt-10" aria-labelledby="active-heading">
        <div className="mb-4 flex items-baseline justify-between gap-4">
          <h2 id="active-heading" className="text-[1.45rem]">
            Active cases <span className="mono ml-1 text-sm font-normal text-ink-muted">{active.length}</span>
          </h2>
          {active.length > 0 && (
            <Link href="/sample" className="hidden text-sm text-ink-muted hover:text-oxblood sm:block">
              See a sample docket →
            </Link>
          )}
        </div>

        {active.length === 0 ? (
          <div className="card border-dashed p-8 text-center sm:p-12">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-ink/[0.05] text-ink-muted">
              <Inbox className="h-5 w-5" aria-hidden />
            </span>
            <h3 className="mt-4 font-display text-xl">The docket is empty.</h3>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-muted">
              File your first idea and open a hearing. Auditova will gather live public evidence, score 14 weighted
              dimensions, argue both sides and hand down a cited BUILD, PIVOT or KILL verdict.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <Link href="/app/new" className="btn btn-primary">
                <FilePlus2 className="h-4 w-4" aria-hidden /> File your first idea
              </Link>
              <Link href="/sample" className="btn btn-outline">
                Read a sample docket
              </Link>
            </div>
          </div>
        ) : (
          <ul className="space-y-3">
            {active.map((c) => (
              <CaseRow key={c.id} c={c} />
            ))}
          </ul>
        )}
      </section>

      {/* Archived */}
      {archived.length > 0 && (
        <section className="mt-10" aria-labelledby="archived-heading">
          <details className="group">
            <summary className="flex cursor-pointer items-center gap-2 text-[1.2rem] font-semibold">
              <Archive className="h-4 w-4 text-ink-muted" aria-hidden />
              <span id="archived-heading">Archived cases</span>
              <span className="mono text-sm font-normal text-ink-muted">{archived.length}</span>
              <ChevronRight className="ml-auto h-4 w-4 text-ink-muted transition-transform group-open:rotate-90" aria-hidden />
            </summary>
            <ul className="mt-4 space-y-3 opacity-90">
              {archived.map((c) => (
                <CaseRow key={c.id} c={c} />
              ))}
            </ul>
          </details>
        </section>
      )}

      <p className="mt-12 flex items-center justify-center gap-2 text-xs text-ink-muted">
        <Gavel className="h-3.5 w-3.5 text-brass-dark" aria-hidden />
        Verdicts are decision support built from public evidence — not investment, legal or financial advice.
      </p>
    </div>
  );
}
