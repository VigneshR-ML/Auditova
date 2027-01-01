import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Gavel,
  History,
  Link2,
  LoaderCircle,
  Pencil,
  Scale,
  TriangleAlert,
} from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { getCaseForUser } from '@/lib/repo';
import { listRunsForCase } from '@/lib/case-service';
import { getQuotaSnapshot } from '@/lib/usage';
import { VerdictBadge } from '@/components/VerdictBadge';
import { ArchiveToggle, OpenHearingButton } from '@/components/app/CaseActions';
import { fmtDate, fmtDateTime } from '@/components/report/Section';
import type { RunStatus, Verdict } from '@/lib/types';

export const dynamic = 'force-dynamic';

function RunStatusChip({ status, progress, verdict, score }: { status: RunStatus; progress: number; verdict: Verdict | null; score: number | null }) {
  if (status === 'queued' || status === 'running') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-brass/40 bg-brass/[0.10] px-2.5 py-1 text-xs font-semibold text-brass-dark">
        <LoaderCircle className="h-3 w-3 animate-spin" aria-hidden />
        {status === 'queued' ? 'Queued' : 'In hearing'} · {Math.round(progress)}%
      </span>
    );
  }
  if (status === 'failed') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-oxblood/30 bg-oxblood/[0.07] px-2.5 py-1 text-xs font-semibold text-oxblood">
        <TriangleAlert className="h-3 w-3" aria-hidden /> Failed
      </span>
    );
  }
  if (status === 'cancelled') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-rule bg-ink/[0.03] px-2.5 py-1 text-xs font-semibold text-ink-muted">
        Cancelled
      </span>
    );
  }
  if (!verdict) return <span className="pill text-ink-muted">Sealed</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <VerdictBadge verdict={verdict} size="sm" />
      {score !== null && <span className="mono text-xs font-semibold text-ink">{score.toFixed(1)}/100</span>}
    </span>
  );
}

export default async function CasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ audit_error?: string }>;
}) {
  const session = await getCurrentSession();
  if (!session) redirect('/login');
  const { id } = await params;
  const { audit_error } = await searchParams;

  const found = await getCaseForUser(id, session.user.id, true);
  if (!found) notFound();

  const [runs, quota] = await Promise.all([listRunsForCase(found.id, session.user.id), getQuotaSnapshot(session.user.id)]);
  const latest = runs[0] ?? null;
  const activeRun = runs.find((r) => r.status === 'queued' || r.status === 'running') ?? null;
  const archived = Boolean(found.archived_at);
  const auditWarning = audit_error ? decodeURIComponent(audit_error).slice(0, 300) : null;

  return (
    <div className="container-page py-8 sm:py-11">
      <Link href="/app" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-oxblood">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to docket
      </Link>

      {archived && (
        <div className="mt-5 flex flex-col gap-3 rounded-[4px] border border-brass/40 bg-brass/[0.08] p-4 text-sm text-ink-soft sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2.5">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-brass-dark" aria-hidden />
            <span>
              <strong className="text-ink">This case is archived</strong> (since {fmtDate(found.archived_at)}). It is
              read-only and does not count toward your active case limit. Restore it to edit or open new hearings.
            </span>
          </p>
          <ArchiveToggle caseId={found.id} archived className="shrink-0" />
        </div>
      )}

      {auditWarning && !archived && (
        <div role="alert" className="mt-5 rounded-[4px] border border-oxblood/30 bg-oxblood/[0.06] px-4 py-3 text-sm text-oxblood">
          The case was filed, but the hearing could not be opened: {auditWarning}
        </div>
      )}

      <header className="mt-6 flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="docket text-brass-dark">Case file · {found.id.slice(0, 8)}</span>
            {latest && <RunStatusChip status={latest.status} progress={latest.progress} verdict={latest.verdict} score={latest.score} />}
          </div>
          <h1 className="mt-2 max-w-3xl text-[2rem] leading-[1.08] sm:text-[2.5rem]">{found.title}</h1>
          <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-ink-soft">{found.one_liner}</p>
        </div>

        {!archived && (
          <div className="flex shrink-0 flex-wrap items-start gap-2.5 lg:flex-col lg:items-end">
            {activeRun ? (
              <Link href={`/app/runs/${activeRun.id}`} className="btn btn-dark">
                <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden /> Hearing in progress <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            ) : (
              <OpenHearingButton
                caseId={found.id}
                hasRuns={runs.length > 0}
                canRunAudit={quota.canRunAudit}
                auditsRemaining={quota.auditsRemaining}
              />
            )}
            <div className="flex items-center gap-2">
              <Link href={`/app/cases/${found.id}/edit`} className="btn btn-outline btn-sm">
                <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit filing
              </Link>
              <ArchiveToggle caseId={found.id} archived={false} />
            </div>
          </div>
        )}
      </header>

      <div className="mt-9 grid gap-6 lg:grid-cols-[1.55fr_1fr]">
        <div className="min-w-0 space-y-6">
          {/* Filing */}
          <section className="card p-5 sm:p-7">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-brass-dark" aria-hidden />
              <h2 className="font-display text-xl">The filing on record</h2>
            </div>
            <p className="mt-4 whitespace-pre-line text-[15px] leading-relaxed text-ink-soft">{found.description}</p>

            <dl className="mt-6 grid gap-x-8 gap-y-4 border-t border-rule pt-5 sm:grid-cols-2">
              <div>
                <dt className="docket-sm text-ink-muted">Paying customer</dt>
                <dd className="mt-1 text-sm leading-relaxed text-ink-soft">{found.customer}</dd>
              </div>
              <div>
                <dt className="docket-sm text-ink-muted">Business model</dt>
                <dd className="mt-1 text-sm leading-relaxed text-ink-soft">{found.business_model}</dd>
              </div>
              {found.price_point && (
                <div>
                  <dt className="docket-sm text-ink-muted">Price point</dt>
                  <dd className="mt-1 text-sm leading-relaxed text-ink-soft">{found.price_point}</dd>
                </div>
              )}
              {found.stage && (
                <div>
                  <dt className="docket-sm text-ink-muted">Stage</dt>
                  <dd className="mt-1 text-sm leading-relaxed text-ink-soft">{found.stage}</dd>
                </div>
              )}
              {found.geography && (
                <div>
                  <dt className="docket-sm text-ink-muted">First market</dt>
                  <dd className="mt-1 text-sm leading-relaxed text-ink-soft">{found.geography}</dd>
                </div>
              )}
              {found.founder_advantage && (
                <div className="sm:col-span-2">
                  <dt className="docket-sm text-ink-muted">Founder advantage</dt>
                  <dd className="mt-1 text-sm leading-relaxed text-ink-soft">{found.founder_advantage}</dd>
                </div>
              )}
              {found.links.length > 0 && (
                <div className="sm:col-span-2">
                  <dt className="docket-sm text-ink-muted">Submitted links</dt>
                  <dd className="mt-1.5">
                    <ul className="space-y-1.5">
                      {found.links.map((href, i) => (
                        <li key={`${href}-${i}`}>
                          <a
                            href={href}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="inline-flex max-w-full items-center gap-1.5 text-sm text-oxblood hover:underline"
                          >
                            <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            <span className="truncate">{href}</span>
                            <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
              {found.notes && (
                <div className="sm:col-span-2">
                  <dt className="docket-sm text-ink-muted">Private notes</dt>
                  <dd className="mt-1 whitespace-pre-line text-sm leading-relaxed text-ink-soft">{found.notes}</dd>
                </div>
              )}
            </dl>
          </section>

          {/* Hearings */}
          <section className="card p-5 sm:p-7">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <History className="h-4 w-4 text-brass-dark" aria-hidden />
                <h2 className="font-display text-xl">Hearings</h2>
              </div>
              <span className="mono text-xs text-ink-muted">{runs.length} total</span>
            </div>

            {runs.length === 0 ? (
              <div className="mt-5 rounded-[4px] border border-dashed border-rule p-6 text-center">
                <Gavel className="mx-auto h-5 w-5 text-ink-muted" aria-hidden />
                <p className="mt-2.5 font-display text-lg">No hearings have been held yet.</p>
                <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-ink-muted">
                  Open a hearing to gather live public evidence, score 14 weighted dimensions, run the adversarial
                  debate and seal a cited verdict.
                </p>
              </div>
            ) : (
              <ol className="mt-4 divide-y divide-rule">
                {runs.map((run) => (
                  <li key={run.id}>
                    <Link
                      href={`/app/runs/${run.id}`}
                      className="group -mx-2 flex flex-col gap-2.5 rounded-[4px] px-2 py-4 transition-colors hover:bg-ink/[0.03] sm:flex-row sm:items-center sm:gap-4"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="mono rounded-[3px] bg-ink px-1.5 py-0.5 text-[11px] font-semibold text-parchment">
                            v{run.version}
                          </span>
                          <RunStatusChip status={run.status} progress={run.progress} verdict={run.verdict} score={run.score} />
                        </div>
                        <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3" aria-hidden />
                            {run.completed_at ? `Sealed ${fmtDateTime(run.completed_at)}` : `Opened ${fmtDateTime(run.created_at)}`}
                          </span>
                          <span className="hidden sm:inline" aria-hidden>·</span>
                          <span>Plan: {run.plan}</span>
                          <span className="hidden sm:inline" aria-hidden>·</span>
                          <span className="truncate">Engine: {run.engine_label}</span>
                        </p>
                        {run.error && run.status === 'failed' && (
                          <p className="mt-1.5 text-xs leading-relaxed text-oxblood">{run.error}</p>
                        )}
                      </div>
                      <span className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-oxblood group-hover:underline">
                        {run.status === 'completed' ? 'Read verdict' : run.status === 'queued' || run.status === 'running' ? 'Watch hearing' : 'Open hearing'}
                        <ChevronRight className="h-4 w-4" aria-hidden />
                      </span>
                    </Link>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {/* Sidebar */}
        <aside className="space-y-4">
          <div className="card p-5">
            <p className="docket text-brass-dark">Record</p>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-muted">Filed</dt>
                <dd className="text-ink-soft">{fmtDate(found.created_at)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-muted">Last updated</dt>
                <dd className="text-ink-soft">{fmtDate(found.updated_at)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-muted">Hearings held</dt>
                <dd className="text-ink-soft">{runs.filter((r) => r.status === 'completed').length}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-muted">Latest verdict</dt>
                <dd>
                  {latest?.status === 'completed' && latest.verdict ? (
                    <VerdictBadge verdict={latest.verdict} size="sm" />
                  ) : (
                    <span className="text-ink-muted">—</span>
                  )}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-muted">Status</dt>
                <dd className="capitalize text-ink-soft">{archived ? 'Archived' : found.status}</dd>
              </div>
            </dl>
            {latest?.status === 'completed' && (
              <Link href={`/app/runs/${latest.id}`} className="btn btn-primary btn-sm mt-5 w-full">
                Read latest verdict <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            )}
          </div>

          <div className="card p-5">
            <div className="flex items-center gap-2">
              <Scale className="h-4 w-4 text-brass-dark" aria-hidden />
              <p className="docket text-brass-dark">What a hearing does</p>
            </div>
            <ol className="mt-4 space-y-3 text-sm leading-relaxed text-ink-soft">
              <li className="flex gap-2.5">
                <span className="mono mt-0.5 text-[11px] font-semibold text-brass-dark">01</span>
                <span>Reads the filing and plans fair, buyer-focused searches.</span>
              </li>
              <li className="flex gap-2.5">
                <span className="mono mt-0.5 text-[11px] font-semibold text-brass-dark">02</span>
                <span>Gathers live evidence from HN, GitHub, Wikipedia, arXiv, Product Hunt, your links and — when configured — web search and Reddit.</span>
              </li>
              <li className="flex gap-2.5">
                <span className="mono mt-0.5 text-[11px] font-semibold text-brass-dark">03</span>
                <span>Scores 14 weighted dimensions and argues both sides, citing evidence for every claim.</span>
              </li>
              <li className="flex gap-2.5">
                <span className="mono mt-0.5 text-[11px] font-semibold text-brass-dark">04</span>
                <span>Re-opens every source to verify each quote. Unsupported dimensions are capped at 30/100, then the judge rules.</span>
              </li>
            </ol>
          </div>

          <div className="rounded-[4px] border border-rule bg-parchment-light/70 p-4 text-xs leading-relaxed text-ink-muted">
            <strong className="text-ink">{quota.limits.name} plan:</strong> {quota.auditsRemaining} of{' '}
            {quota.auditsLimit} audits left this period · {quota.activeCases}/{quota.maxActiveCases} active cases.{' '}
            <Link href="/app/billing" className="link">
              Manage plan
            </Link>
          </div>
        </aside>
      </div>
    </div>
  );
}
