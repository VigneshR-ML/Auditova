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
  size = 'md',
  className = '',
}: {
  caseId: string;
  hasRuns?: boolean;
  canRunAudit: boolean;
  auditsRemaining: number;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsUpgrade, setNeedsUpgrade] = useState(false);
  const sizeCls = size === 'lg' ? 'btn-lg' : size === 'sm' ? 'btn-sm' : '';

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
    <div className={`flex flex-col items-stretch gap-2 sm:items-end ${className}`}>
      <button type="button" onClick={start} disabled={busy || !canRunAudit} className={`btn btn-primary ${sizeCls}`}>
        {busy ? <Spinner /> : <Gavel className="h-4 w-4" aria-hidden />}
        {busy ? 'Opening hearing…' : hasRuns ? 'Re-run hearing' : 'Open hearing'}
        {!busy && canRunAudit && <ArrowRight className="h-4 w-4" aria-hidden />}
      </button>
      {!canRunAudit && !error && (
        <p className="text-xs text-ink-muted">
          No audits left this period.{' '}
          <Link href="/app/billing" className="link">
            See plans
          </Link>
        </p>
      )}
      {canRunAudit && !error && (
        <p className="text-xs text-ink-muted">
          Uses 1 of {auditsRemaining} remaining audit{auditsRemaining === 1 ? '' : 's'}
        </p>
      )}
      {error && (
        <p role="alert" className="flex max-w-xs items-start gap-1.5 text-xs leading-relaxed text-oxblood">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>
            {error}
            {needsUpgrade && (
              <>
                {' '}
                <Link href="/app/billing" className="font-semibold underline underline-offset-2">
                  Compare plans
                </Link>
              </>
            )}
          </span>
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
    <span className={`inline-flex flex-col items-start gap-1 ${className}`}>
      <button
        type="button"
        onClick={toggle}
        disabled={busy}
        className={`btn btn-sm ${archived ? 'btn-forest' : 'btn-outline'}`}
      >
        {busy ? <Spinner /> : archived ? <ArchiveRestore className="h-3.5 w-3.5" aria-hidden /> : <Archive className="h-3.5 w-3.5" aria-hidden />}
        {busy ? 'Working…' : archived ? 'Restore case' : 'Archive case'}
      </button>
      {error && (
        <span role="alert" className="max-w-xs text-xs leading-relaxed text-oxblood">
          {error}
        </span>
      )}
    </span>
  );
}
