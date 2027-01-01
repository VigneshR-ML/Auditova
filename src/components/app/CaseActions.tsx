'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Archive, ArchiveRestore, ArrowRight, Gavel, LoaderCircle, TriangleAlert } from 'lucide-react';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client';
import type { RunRecord } from '@/lib/types';

function Spinner() {
  return <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />;
}

export function OpenHearingButton({
  caseId,
  hasRuns = false,
  canRunAudit,
  auditsRemaining,
  className = '',
}: {
  caseId: string;
  hasRuns?: boolean;
  canRunAudit: boolean;
  auditsRemaining: number;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsUpgrade, setNeedsUpgrade] = useState(false);

  async function start() {
    if (busy) return;
    setError(null);
    setNeedsUpgrade(false);
    setBusy(true);
    try {
      const { run } = await apiFetch<{ run: RunRecord }>(`/api/cases/${caseId}/audits`, { method: 'POST' });
      router.push(`/app/runs/${run.id}`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'CASE_BUSY' && err.details && typeof err.details === 'object') {
          const runId = (err.details as { run_id?: string }).run_id;
          if (runId) {
            router.push(`/app/runs/${runId}`);
            return;
          }
        }
        if (err.code === 'QUOTA_EXCEEDED' || err.code === 'UPGRADE_REQUIRED') {
          setNeedsUpgrade(true);
        }
      }
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className={`case-action-stack ${className}`}>
      <button type="button" onClick={start} disabled={busy || !canRunAudit} className="button">
        {busy ? <Spinner /> : <Gavel size={15} aria-hidden />}
        {busy ? 'Opening hearing…' : hasRuns ? 'Re-run hearing' : 'Open hearing'}
        {!busy && canRunAudit && <ArrowRight size={15} aria-hidden />}
      </button>
      {!canRunAudit && !error && (
        <p className="case-action-note">
          No audits left this period. <Link href="/app/billing">See plans</Link>
        </p>
      )}
      {canRunAudit && !error && (
        <p className="case-action-note">
          Uses 1 of {auditsRemaining} remaining audit{auditsRemaining === 1 ? '' : 's'}
        </p>
      )}
      {error && (
        <p className="auth-error case-action-error" role="alert">
          <TriangleAlert size={13} aria-hidden /> {error}
          {needsUpgrade && (
            <>
              {' '}
              <Link href="/app/billing">Compare plans</Link>
            </>
          )}
        </p>
      )}
    </div>
  );
}

export function ArchiveToggle({
  caseId,
  archived,
  className = '',
}: {
  caseId: string;
  archived: boolean;
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function toggle() {
    if (busy) return;
    setError(null);
    setBusy(true);
    try {
      await apiFetch(`/api/cases/${caseId}/archive`, { method: 'POST', body: { archived: !archived } });
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <span className={`case-action-stack case-action-inline ${className}`}>
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        className={archived ? 'button' : 'button button-secondary'}
      >
        {busy ? (
          <Spinner />
        ) : archived ? (
          <ArchiveRestore size={15} aria-hidden />
        ) : (
          <Archive size={15} aria-hidden />
        )}
        {busy ? 'Working…' : archived ? 'Restore case' : 'Archive case'}
      </button>
      {error && (
        <em className="case-action-error" role="alert">
          {error}
        </em>
      )}
    </span>
  );
}
