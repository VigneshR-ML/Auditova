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
  const [panelOpen, setPanelOpen] = useState(false);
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
    <div className="report-actions">
      {exportsAllowed ? (
        <>
          <a href={`/api/runs/${runId}/export?format=envelope`} className="button button-quiet" download>
            <FileJson size={14} aria-hidden /> Evidence Envelope
          </a>
          <a href={`/api/runs/${runId}/export?format=csv`} className="button button-quiet" download>
            <FileSpreadsheet size={14} aria-hidden /> Claims CSV
          </a>
        </>
      ) : (
        <>
          <Link
            href="/app/billing"
            className="button button-quiet"
            title="Evidence Envelope exports are available on Pro and Ultra"
          >
            <Lock size={14} aria-hidden /> Envelope <span className="mark mark-warning">Pro</span>
          </Link>
          <Link href="/app/billing" className="button button-quiet" title="CSV exports are available on Pro and Ultra">
            <Lock size={14} aria-hidden /> Claims CSV <span className="mark mark-warning">Pro</span>
          </Link>
        </>
      )}

      <button type="button" className="button button-quiet" onClick={() => window.print()}>
        <Printer size={14} aria-hidden /> Print
      </button>

      <details className="report-share" open={panelOpen} onToggle={(e) => setPanelOpen(e.currentTarget.open)}>
        <summary className="button button-quiet">
          <Share2 size={14} aria-hidden /> Share
        </summary>
        <div className="report-share-panel" onClick={(e) => e.stopPropagation()}>
          {error && (
            <p className="auth-error" role="alert">
              <TriangleAlert size={13} aria-hidden /> {error}
              {needsUpgrade && (
                <>
                  {' '}
                  <Link href="/app/billing">Compare plans</Link>
                </>
              )}
            </p>
          )}
          {shareAllowed ? (
            <>
              <p className="share-live">
                {shareEnabled && shareUrl
                  ? 'The read-only link is live — anyone with it can read the sealed report without signing in.'
                  : 'No share link exists yet. Creating one lets anyone with the link read the sealed report.'}
              </p>
              {shareEnabled && shareUrl && (
                <div className="report-share-row">
                  <input
                    ref={inputRef}
                    readOnly
                    value={absoluteUrl || shareUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="Public share link"
                  />
                  <button type="button" className="button" onClick={copyLink}>
                    {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                  <a href={shareUrl} target="_blank" rel="noopener noreferrer" className="button button-secondary">
                    <ExternalLink size={14} aria-hidden /> View
                  </a>
                </div>
              )}
              <div className="report-share-buttons">
                <button
                  type="button"
                  className={shareEnabled ? 'button button-secondary' : 'button'}
                  onClick={() => toggleShare(!shareEnabled)}
                  disabled={busy}
                >
                  {busy ? (
                    <Spinner />
                  ) : shareEnabled ? (
                    <Link2 size={14} aria-hidden />
                  ) : (
                    <Share2 size={14} aria-hidden />
                  )}
                  {busy ? 'Working…' : shareEnabled ? 'Turn off link' : 'Create read-only link'}
                </button>
              </div>
            </>
          ) : (
            <p className="auth-notice">
              Read-only share links are included on Pro and Ultra.{' '}
              <Link href="/app/billing">Compare plans</Link>
            </p>
          )}
          {!exportsAllowed && (
            <p className="report-share-note">
              You are on the {planName} plan. Evidence Envelope exports, CSV exports and read-only share links are
              included on Pro and Ultra.
            </p>
          )}
        </div>
      </details>
    </div>
  );
}
