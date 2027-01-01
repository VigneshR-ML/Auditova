import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowRight, ExternalLink, Gavel } from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { getCaseForUser } from '@/lib/repo';
import { listRunsForCase } from '@/lib/case-service';
import { getQuotaSnapshot } from '@/lib/usage';
import { VerdictBadge } from '@/components/VerdictBadge';
import { ArchiveToggle, OpenHearingButton } from '@/components/app/CaseActions';
import { fmtDate, fmtDateTime, Mark } from '@/components/report/Section';

export const dynamic = 'force-dynamic';

function CaseStatusMark({ status, archived }: { status: string; archived: boolean }) {
  if (archived) return <Mark tone="quiet">Archived</Mark>;
  if (status === 'running') return <Mark tone="research">Running</Mark>;
  if (status === 'ready') return <Mark tone="support">Ready</Mark>;
  if (status === 'failed') return <Mark tone="against">Failed</Mark>;
  return <Mark tone="warning">Draft</Mark>;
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
    <div className="app-page case-file-page">
      <div className="app-page-header">
        <div>
          <span className="figure-label">
            CASE FILE / {found.id.slice(0, 8).toUpperCase()}{' '}
            {latest ? `· ${latest.status === 'completed' ? `LATEST V${latest.version} SEALED` : latest.status.toUpperCase()}` : '· NOT HEARD'}
          </span>
          <h1>{found.title}</h1>
          <p>{found.one_liner}</p>
        </div>
        {!archived && (
          <div className="page-header-actions case-file-actions">
            {activeRun ? (
              <Link href={`/app/runs/${activeRun.id}`} className="button">
                <Gavel size={15} aria-hidden /> Hearing in progress <ArrowRight size={15} aria-hidden />
              </Link>
            ) : (
              <OpenHearingButton
                caseId={found.id}
                hasRuns={runs.length > 0}
                canRunAudit={quota.canRunAudit}
                auditsRemaining={quota.auditsRemaining}
              />
            )}
            <Link href={`/app/cases/${found.id}/edit`} className="button button-secondary">
              Edit filing
            </Link>
            <ArchiveToggle caseId={found.id} archived={false} />
          </div>
        )}
      </div>

      {archived && (
        <p className="auth-notice case-file-notice" role="status">
          <strong>This case is archived</strong> (since {fmtDate(found.archived_at)}). It is read-only and does not
          count toward your active case limit. Restore it to edit or open new hearings.
        </p>
      )}
      {auditWarning && !archived && (
        <p className="auth-error case-file-notice" role="alert">
          The case was filed, but the hearing could not be opened: {auditWarning}
        </p>
      )}

      <div className="case-file-layout">
        <div className="case-file-main">
          {/* ── The filing ─────────────────────────────────────────────────── */}
          <section aria-label="The filing on record">
            <p className="document-subhead">The filing on record</p>
            <p className="report-lede case-file-description">{found.description}</p>
            <div className="brief-grid-document">
              <div>
                <span>PAYING CUSTOMER</span>
                <p>{found.customer}</p>
              </div>
              <div>
                <span>BUSINESS MODEL</span>
                <p>{found.business_model}</p>
              </div>
              {found.price_point ? (
                <div>
                  <span>PRICE POINT</span>
                  <p>{found.price_point}</p>
                </div>
              ) : null}
              {found.stage ? (
                <div>
                  <span>STAGE</span>
                  <p>{found.stage}</p>
                </div>
              ) : null}
              {found.geography ? (
                <div>
                  <span>FIRST MARKET</span>
                  <p>{found.geography}</p>
                </div>
              ) : null}
              {found.founder_advantage ? (
                <div className="brief-wide">
                  <span>FOUNDER ADVANTAGE</span>
                  <p>{found.founder_advantage}</p>
                </div>
              ) : null}
            </div>

            {found.links.length > 0 && (
              <div className="ruling-block">
                <p className="document-subhead">Submitted links</p>
                <ul className="case-links">
                  {found.links.map((href, i) => (
                    <li key={`${href}-${i}`}>
                      <a href={href} target="_blank" rel="noopener noreferrer nofollow">
                        {href} <ExternalLink size={12} aria-hidden />
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {found.notes && (
              <div className="ruling-block">
                <p className="document-subhead">Private notes</p>
                <p className="case-file-notes">{found.notes}</p>
              </div>
            )}
          </section>

          {/* ── Hearings ─────────────────────────────────────────────────────── */}
          <section aria-label="Hearings on record">
            <p className="document-subhead">
              Hearings on record <em className="form-count">{runs.length}</em>
            </p>
            {runs.length === 0 ? (
              <div className="unknown-panel">
                <b aria-hidden>!</b>
                <p>
                  <strong>No hearings have been held yet.</strong> Open a hearing to gather live public evidence,
                  score 14 weighted dimensions, run the adversarial debate and seal a cited verdict.
                </p>
              </div>
            ) : (
              <div className="version-list">
                {runs.map((run) => (
                  <article key={run.id}>
                    <div>
                      <b>v{run.version}</b>
                      <span>HEARING</span>
                    </div>
                    <div>
                      <b>{run.status.toUpperCase()}</b>
                      <span>STATUS</span>
                    </div>
                    <div>
                      <b>{run.status === 'completed' ? (run.verdict ?? '—') : run.status === 'running' || run.status === 'queued' ? `${Math.round(run.progress)}%` : '—'}</b>
                      <span>{run.status === 'completed' ? 'VERDICT' : run.status === 'running' || run.status === 'queued' ? 'PROGRESS' : 'VERDICT'}</span>
                    </div>
                    <div>
                      <b>{run.status === 'completed' && run.score !== null ? run.score.toFixed(1) : '—'}</b>
                      <span>SCORE</span>
                    </div>
                    <p>
                      {run.completed_at ? `Sealed ${fmtDateTime(run.completed_at)}` : `Opened ${fmtDateTime(run.created_at)}`}{' '}
                      · {run.plan} · {run.engine_label}
                      {run.error && run.status === 'failed' ? ` · ${run.error}` : ''}
                    </p>
                    <Link href={`/app/runs/${run.id}`}>
                      {run.status === 'completed'
                        ? 'Read verdict'
                        : run.status === 'queued' || run.status === 'running'
                          ? 'Watch hearing'
                          : 'Open hearing'}{' '}
                      <ArrowRight size={12} aria-hidden />
                    </Link>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* ── Aside ──────────────────────────────────────────────────────────── */}
        <aside className="case-file-aside">
          <div className="coverage-panel">
            <div className="coverage-title">
              <span>CASE RECORD</span>
              <CaseStatusMark status={found.status} archived={archived} />
            </div>
            <dl className="intake-facts case-record-facts">
              <div>
                <dt>FILED</dt>
                <dd>{fmtDate(found.created_at).toUpperCase()}</dd>
              </div>
              <div>
                <dt>LAST UPDATED</dt>
                <dd>{fmtDate(found.updated_at).toUpperCase()}</dd>
              </div>
              <div>
                <dt>HEARINGS HELD</dt>
                <dd>{runs.filter((r) => r.status === 'completed').length}</dd>
              </div>
              <div>
                <dt>LATEST VERDICT</dt>
                <dd>
                  {latest?.status === 'completed' && latest.verdict ? (
                    <VerdictBadge verdict={latest.verdict} size="sm" />
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
            </dl>
            {latest?.status === 'completed' && (
              <Link href={`/app/runs/${latest.id}`} className="button">
                Read latest verdict <ArrowRight size={15} aria-hidden />
              </Link>
            )}
          </div>

          <div className="coverage-panel">
            <div className="coverage-title">
              <span>WHAT A HEARING DOES</span>
            </div>
            <ul className="grill-scope-list case-file-steps">
              <li>
                <b>01</b>
                <span>
                  <strong>Plans fair, buyer-focused searches</strong> from the filing — never the raw pitch.
                </span>
              </li>
              <li>
                <b>02</b>
                <span>
                  <strong>Gathers live evidence</strong> from HN, GitHub, Wikipedia, arXiv, Product Hunt, your links
                  and — when configured — web search and Reddit.
                </span>
              </li>
              <li>
                <b>03</b>
                <span>
                  <strong>Scores 14 weighted dimensions</strong> and argues both sides, citing evidence for every
                  claim.
                </span>
              </li>
              <li>
                <b>04</b>
                <span>
                  <strong>Re-opens every source</strong> to verify each quote. Unsupported dimensions are capped at
                  30/100, then the judge rules.
                </span>
              </li>
            </ul>
          </div>

          <p className="docket-strip-note">
            <strong>{quota.limits.name} plan:</strong> {quota.auditsRemaining} of {quota.auditsLimit} audits left this
            period · {quota.activeCases}/{quota.maxActiveCases} active cases. <Link href="/app/billing">Manage plan</Link>
          </p>
        </aside>
      </div>
    </div>
  );
}
