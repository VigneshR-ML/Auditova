'use client';

import { useDeferredValue, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, FileText, Plus, Search } from 'lucide-react';
import { VerdictBadge } from '@/components/VerdictBadge';
import { fmtDate } from '@/components/report/Section';
import type { CaseSummary } from '@/lib/case-service';

function hearingLabel(c: CaseSummary): { label: string; tone: string } {
  const run = c.latest_run;
  if (c.archived_at) return { label: 'ARCHIVED', tone: 'mark-neutral' };
  if (!run) return { label: 'NOT HEARD', tone: 'mark-warning' };
  if (run.status === 'completed') return { label: `REPORTED · v${run.version}`, tone: 'mark-support' };
  if (run.status === 'failed') return { label: 'HEARING FAILED', tone: 'mark-against' };
  if (run.status === 'cancelled') return { label: 'CANCELLED', tone: 'mark-neutral' };
  return { label: `IN HEARING · ${Math.round(run.progress)}%`, tone: 'mark-research' };
}

function DocketRow({ c }: { c: CaseSummary }) {
  const run = c.latest_run;
  const status = hearingLabel(c);
  const reported = run?.status === 'completed' && run.verdict;
  const href = reported ? `/app/runs/${run.id}` : `/app/cases/${c.id}`;
  return (
    <Link href={href} className="docket-row">
      <div className="case-title-cell">
        <span>CASE / {c.id.slice(0, 8).toUpperCase()}</span>
        <strong>{c.title}</strong>
        <span className="case-record-meta">
          <span className={`mark ${status.tone}`}>{status.label}</span>
          <span>{c.customer}</span>
          <span>Updated {fmtDate(c.updated_at)}</span>
        </span>
        {!run && <small>OPEN THE CASE FILE TO START A HEARING</small>}
      </div>
      <span className="case-measures">
        <span className="case-verdict">
          <small>Verdict</small>
          {reported && run.verdict ? <VerdictBadge verdict={run.verdict} size="sm" /> : <span>Pending</span>}
        </span>
        <span className="docket-score">
          <small>Score</small>
          <b>
            {run?.status === 'completed' && run.score !== null ? run.score.toFixed(1) : '—'}
            {run?.status === 'completed' && run.score !== null && <small>/100</small>}
          </b>
        </span>
        <span className="docket-confidence">
          <small>Hearing</small>
          <b>{run ? `v${run.version}` : '—'}</b>
        </span>
      </span>
      <ChevronRight size={16} aria-hidden />
    </Link>
  );
}

export function DocketList({ active, archived }: { active: CaseSummary[]; archived: CaseSummary[] }) {
  const [search, setSearch] = useState('');
  const deferredSearch = useDeferredValue(search);
  const query = deferredSearch.trim().toLowerCase();
  const filtered = query
    ? active.filter(
        (c) => c.title.toLowerCase().includes(query) || c.one_liner.toLowerCase().includes(query) || c.customer.toLowerCase().includes(query),
      )
    : active;

  return (
    <>
      <section className="docket-controls" aria-label="Search cases">
        <span className="docket-register-label">
          CASE REGISTER <b>{filtered.length}</b>
        </span>
        <label className="control-search">
          <Search size={16} aria-hidden />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search private cases"
            aria-label="Search private cases"
          />
        </label>
      </section>

      <section className="docket-table" aria-label="Private case register">
        {filtered.length > 0 ? (
          filtered.map((c) => <DocketRow key={c.id} c={c} />)
        ) : (
          <div className="empty-state">
            <FileText size={20} aria-hidden />
            <div>
              <b>{query ? 'No cases match your search.' : 'Your first question belongs here.'}</b>
              <p>
                {query
                  ? 'Try a different word from the case title.'
                  : 'Open a case to keep the evidence, questions, and next steps together.'}
              </p>
              {query ? (
                <button type="button" className="button button-secondary" onClick={() => setSearch('')}>
                  Clear search
                </button>
              ) : (
                <Link href="/app/new" className="button">
                  <Plus size={16} aria-hidden /> Open new case
                </Link>
              )}
            </div>
          </div>
        )}
      </section>

      {archived.length > 0 && (
        <details className="docket-archive">
          <summary>
            ARCHIVED CASES <b>{archived.length}</b>
          </summary>
          <div className="docket-table">
            {archived.map((c) => (
              <DocketRow key={c.id} c={c} />
            ))}
          </div>
        </details>
      )}
    </>
  );
}
