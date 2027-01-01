'use client';

import { useRef, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import {
  Check,
  Copy,
  ExternalLink,
  FileJson,
  FileSpreadsheet,
  Link2,
  LoaderCircle,
  Lock,
  Printer,
  Share2,
  TriangleAlert,
} from 'lucide-react';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client';

function Spinner() {
  return <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />;
}

export function ReportActions({
  runId,
  planName,
  exportsAllowed,
  shareAllowed,
  initialShareEnabled,
  initialShareUrl,
}: {
  runId: string;
  planName: string;
  exportsAllowed: boolean;
  shareAllowed: boolean;
  initialShareEnabled: boolean;
  initialShareUrl: string | null;
}) {
  const [shareEnabled, setShareEnabled] = useState(initialShareEnabled && Boolean(initialShareUrl));
  const [shareUrl, setShareUrl] = useState<string | null>(initialShareUrl);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsUpgrade, setNeedsUpgrade] = useState(false);
  const [copied, setCopied] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // The origin is only known in the browser; useSyncExternalStore keeps the
  // server snapshot ("") and the hydrated client snapshot in sync without a
  // setState-in-effect cascade.
  const origin = useSyncExternalStore(
    () => () => {},
    () => window.location.origin,
    () => '',
  );

  const absoluteUrl = shareUrl ? `${origin}${shareUrl}` : '';

  async function toggleShare(enable: boolean) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNeedsUpgrade(false);
    try {
      const res = await apiFetch<{ share_enabled: boolean; share_url: string | null }>(`/api/runs/${runId}/share`, {
        method: 'POST',
        body: { enabled: enable },
      });
      setShareEnabled(res.share_enabled && Boolean(res.share_url));
      setShareUrl(res.share_url);
      setCopied(false);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'UPGRADE_REQUIRED') setNeedsUpgrade(true);
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!absoluteUrl) return;
    try {
      await navigator.clipboard.writeText(absoluteUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API can be blocked (permissions / insecure context) — fall back to selecting the field.
      inputRef.current?.focus();
      inputRef.current?.select();
      try {
        document.execCommand('copy');
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      } catch {
        setError('Could not copy automatically — select the link and copy it manually.');
      }
    }
  }

  return (
    <div className="card p-4 sm:p-5">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <span className="docket mr-1 text-brass-dark">Report tools</span>

          {exportsAllowed ? (
            <>
              <a href={`/api/runs/${runId}/export?format=envelope`} className="btn btn-dark btn-sm" download>
                <FileJson className="h-3.5 w-3.5" aria-hidden /> Evidence Envelope · JSON
              </a>
              <a href={`/api/runs/${runId}/export?format=csv`} className="btn btn-outline btn-sm" download>
                <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden /> Claims · CSV
              </a>
            </>
          ) : (
            <>
              <Link href="/app/billing" className="btn btn-outline btn-sm" title="Evidence Envelope exports are available on Pro and Ultra">
                <Lock className="h-3.5 w-3.5" aria-hidden /> Evidence Envelope
                <span className="pill ml-1 border-brass/40 bg-brass/[0.08] text-[10px] text-brass-dark">Pro</span>
              </Link>
              <Link href="/app/billing" className="btn btn-outline btn-sm" title="CSV exports are available on Pro and Ultra">
                <Lock className="h-3.5 w-3.5" aria-hidden /> Claims CSV
                <span className="pill ml-1 border-brass/40 bg-brass/[0.08] text-[10px] text-brass-dark">Pro</span>
              </Link>
            </>
          )}

          <button type="button" onClick={() => window.print()} className="btn btn-ghost btn-sm">
            <Printer className="h-3.5 w-3.5" aria-hidden /> Print / PDF
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {shareAllowed ? (
            !shareEnabled ? (
              <button type="button" onClick={() => toggleShare(true)} disabled={busy} className="btn btn-primary btn-sm">
                {busy ? <Spinner /> : <Share2 className="h-3.5 w-3.5" aria-hidden />}
                {busy ? 'Creating link…' : 'Create read-only share link'}
              </button>
            ) : (
              <button type="button" onClick={() => toggleShare(false)} disabled={busy} className="btn btn-outline btn-sm">
                {busy ? <Spinner /> : <Link2 className="h-3.5 w-3.5" aria-hidden />}
                {busy ? 'Turning off…' : 'Turn off share link'}
              </button>
            )
          ) : (
            <Link href="/app/billing" className="btn btn-outline btn-sm" title="Share links are available on Pro and Ultra">
              <Lock className="h-3.5 w-3.5" aria-hidden /> Share link
              <span className="pill ml-1 border-brass/40 bg-brass/[0.08] text-[10px] text-brass-dark">Pro</span>
            </Link>
          )}
        </div>
      </div>

      {shareEnabled && shareUrl && (
        <div className="mt-4 rounded-[4px] border border-forest/25 bg-forest/[0.04] p-3.5 sm:p-4">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-forest">
            <Share2 className="h-3.5 w-3.5" aria-hidden /> Read-only link is live
            <span className="font-normal text-ink-muted">— anyone with this link can read the sealed report, without signing in.</span>
          </p>
          <div className="mt-2.5 flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              ref={inputRef}
              readOnly
              value={absoluteUrl || shareUrl}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Public share link"
              className="mono input min-w-0 flex-1 !py-2 !text-xs"
            />
            <div className="flex shrink-0 items-center gap-2">
              <button type="button" onClick={copyLink} className="btn btn-forest btn-sm">
                {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                {copied ? 'Copied' : 'Copy link'}
              </button>
              <a href={shareUrl} target="_blank" rel="noopener noreferrer" className="btn btn-outline btn-sm">
                <ExternalLink className="h-3.5 w-3.5" aria-hidden /> View
              </a>
            </div>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-oxblood">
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

      {!exportsAllowed && (
        <p className="mt-3 text-xs leading-relaxed text-ink-muted">
          You are on the {planName} plan. Evidence Envelope exports, CSV exports and read-only share links are included
          on Pro and Ultra.{' '}
          <Link href="/app/billing" className="link">
            Compare plans
          </Link>
        </p>
      )}
    </div>
  );
}
