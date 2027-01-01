'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Ban, Check, LoaderCircle, RotateCcw } from 'lucide-react';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client';
import type { RunPayload } from '@/lib/run-service';
import type { RunRecord } from '@/lib/types';
import { Mark } from '@/components/report/Section';

function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return <LoaderCircle className={`${className} animate-spin`} aria-hidden />;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

export function HearingProgress({ initial }: { initial: RunPayload }) {
  const router = useRouter();
  const [payload, setPayload] = useState<RunPayload>(initial);
  const [hint, setHint] = useState<string | null>(null);
  const [fatal, setFatal] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);
  const failures = useRef(0);
  const transitioned = useRef(false);

  const { run, evidence } = payload;
  const isActive = run.status === 'queued' || run.status === 'running';
  const steps = run.steps ?? [];

  // Poll the tick endpoint sequentially (one in-flight request at a time).
  useEffect(() => {
    if (!isActive || fatal) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();

    const schedule = (delay: number) => {
      if (!stop) timer = setTimeout(poll, delay);
    };

    async function poll() {
      if (stop) return;
      try {
        const next = await apiFetch<RunPayload>(`/api/runs/${run.id}/tick`, {
          method: 'POST',
          signal: controller.signal,
        });
        if (stop) return;
        failures.current = 0;
        setHint(null);
        setPayload(next);
        if (next.run.status === 'queued' || next.run.status === 'running') {
          schedule(850);
        } else {
          // Terminal: let the server component swap in the sealed report or error panel.
          if (!transitioned.current) {
            transitioned.current = true;
            setOpening(true);
            router.refresh();
            // In case the refresh is slow, keep a light retry loop on the client.
            timer = setTimeout(() => {
              if (!stop) router.refresh();
            }, 4000);
          }
        }
      } catch (err) {
        if (stop) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof ApiClientError && (err.status === 401 || err.status === 403 || err.status === 404)) {
          setFatal(true);
          setHint(errorMessage(err));
          return;
        }
        failures.current += 1;
        setHint(
          failures.current >= 3
            ? 'The connection dropped while waiting for the court. Retrying — your hearing keeps running on the server.'
            : 'Connection hiccup — retrying…',
        );
        schedule(Math.min(4000, 1000 + failures.current * 500));
      }
    }

    schedule(650);
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run.id, isActive, fatal]);

  const cancel = useCallback(async () => {
    if (cancelling) return;
    setCancelling(true);
    setCancelError(null);
    try {
      const next = await apiFetch<RunPayload>(`/api/runs/${run.id}/cancel`, { method: 'POST' });
      setPayload(next);
      setConfirmCancel(false);
      router.refresh();
    } catch (err) {
      setCancelError(errorMessage(err));
    } finally {
      setCancelling(false);
    }
  }, [cancelling, run.id, router]);

  async function startAgain() {
    if (retrying) return;
    setRetrying(true);
    setRetryError(null);
    try {
      const res = await apiFetch<{ run: RunRecord }>(`/api/cases/${run.case_id}/audits`, { method: 'POST' });
      router.push(`/app/runs/${res.run.id}`);
    } catch (err) {
      setRetryError(errorMessage(err));
      setRetrying(false);
    }
  }

  // ── Failed / cancelled terminal view ───────────────────────────────────────
  if (run.status === 'failed' || run.status === 'cancelled') {
    const failed = run.status === 'failed';
    return (
      <div className="app-page proceedings-page">
        <div className="app-page-header">
          <div>
            <span className="figure-label">
              RUN / {run.id.slice(0, 8).toUpperCase()} / {failed ? 'FAILED' : 'CANCELLED'}
            </span>
            <h1>{failed ? 'The court could not complete this hearing.' : 'This hearing was cancelled.'}</h1>
            <p>
              {failed
                ? run.error || 'A step in the pipeline failed repeatedly and the hearing was stopped.'
                : 'No verdict was sealed. Nothing from this attempt counts against your audit allowance.'}
            </p>
          </div>
          <div className="page-header-actions">
            <button type="button" className="button" onClick={startAgain} disabled={retrying}>
              {retrying ? <Spinner className="h-4 w-4" /> : <RotateCcw size={15} aria-hidden />}
              {retrying ? 'Opening hearing…' : 'Open a new hearing'}
            </button>
            <Link href={`/app/cases/${run.case_id}`} className="button button-secondary">
              Back to case file
            </Link>
          </div>
        </div>

        <section className="proceedings-status">
          <div>
            <span>TERMINAL STATE</span>
            <h2>{failed ? 'HEARING FAILED' : 'HEARING CANCELLED'}</h2>
            <p>
              Your audit credit for this hearing was refunded automatically. Sealed reports from earlier versions are
              untouched.
            </p>
          </div>
          <div className="proceeding-progress" role="status">
            <span>{failed ? 'NO VERDICT WAS SEALED' : 'STOPPED BEFORE THE VERDICT'}</span>
            <div className="proceedings-progress-dots" aria-hidden>
              {steps.map((_, i) => (
                <i className="stopped" key={i} />
              ))}
            </div>
            <small>ENGINE: {run.engine_label.toUpperCase()}</small>
          </div>
        </section>

        {retryError ? (
          <p className="auth-error" role="alert">
            {retryError}
          </p>
        ) : null}

        <details className="docket-archive">
          <summary>HEARING DETAILS</summary>
          <p className="proceedings-note">
            Run {run.id} · v{run.version} · {run.engine_label} · opened{' '}
            {new Date(run.created_at).toLocaleString('en-US')}
          </p>
        </details>
      </div>
    );
  }

  // ── Active hearing ──────────────────────────────────────────────────────────
  const total = steps.length || 1;
  const doneCount = Math.min(run.step_index, total);
  const progress =
    run.status === 'completed' ? 100 : Math.max(2, Math.min(99, run.progress || Math.round((doneCount / total) * 100)));
  const activeStep = steps[Math.min(run.step_index, total - 1)];
  const evidenceCount = evidence.length;
  const queries = run.usage?.queries ?? 0;
  const usageEvidence = run.usage?.evidence_docs ?? 0;
  const shown = evidence.slice(0, 8);

  return (
    <div className="app-page proceedings-page">
      <div className="app-page-header">
        <div>
          <span className="figure-label">
            RUN / {run.id.slice(0, 8).toUpperCase()} / HEARING V{run.version}
          </span>
          <h1>The evidence desk is working.</h1>
          <p>
            “{run.title}” — live public evidence is being gathered, checked and argued. You can leave this page; the
            hearing keeps running on the server and resumes on its own if anything interrupts it.
          </p>
        </div>
        <div className="page-header-actions">
          <Link href={`/app/cases/${run.case_id}`} className="button button-secondary">
            Case file
          </Link>
          <Link href="/app" className="button button-quiet">
            Leave to docket
          </Link>
        </div>
      </div>

      <section className="proceedings-status">
        <div>
          <span>CURRENT STAGE</span>
          <h2>
            {run.status === 'queued'
              ? 'QUEUED'
              : (activeStep?.label ?? 'WRAPPING UP').toUpperCase()}
          </h2>
          <p>
            {run.status === 'queued'
              ? 'Waiting for a free step — stage updates appear here as the hearing progresses.'
              : activeStep
                ? `${activeStep.label} · typically a minute or two on the rules engine, longer with an LLM and web search configured.`
                : 'Wrapping up — the verdict is being sealed.'}
          </p>
        </div>
        <div className="proceeding-progress" role="status" aria-live="polite">
          <span>
            {run.status === 'queued' ? 'WAITING FOR A STEP' : `STEP ${Math.min(doneCount + 1, total)} OF ${total}`}
          </span>
          <div className="proceedings-progress-dots" aria-hidden>
            {steps.map((step, idx) => (
              <i
                className={idx < doneCount ? 'done' : idx === doneCount ? 'active' : undefined}
                key={step.key}
              />
            ))}
          </div>
          <small>{progress}% COMPLETE</small>
        </div>
      </section>

      {hint ? (
        <p className={fatal ? 'auth-error' : 'auth-notice'} role="status">
          {hint}
          {fatal ? (
            <>
              {' '}
              <Link href="/login">Sign in again</Link>
            </>
          ) : null}
        </p>
      ) : null}

      <div className="proceedings-layout">
        <section className="stage-panel">
          <div className="stage-list">
            {steps.map((step, idx) => {
              const complete = idx < doneCount;
              const current = idx === doneCount;
              return (
                <div className={`stage-row ${complete ? 'complete' : current ? 'current' : 'pending'}`} key={step.key}>
                  <span>{pad2(idx + 1)}</span>
                  <b>{(step.short || step.label).toUpperCase()}</b>
                  <i>
                    {complete ? (
                      <>
                        <Check size={14} />
                        <span className="sr-only">Complete</span>
                      </>
                    ) : current ? (
                      'IN PROGRESS'
                    ) : (
                      'PENDING'
                    )}
                  </i>
                </div>
              );
            })}
          </div>
          <div className="activity-log">
            <div>
              <span>RUN ACTIVITY</span>
              <small>RUN/{run.id.slice(0, 12).toUpperCase()}</small>
            </div>
            <p>
              EVIDENCE KEPT {evidenceCount || usageEvidence} · SEARCHES {queries} · DEBATE ROUNDS{' '}
              {run.budget?.debateRounds ?? 1}
            </p>
            <p>
              ENGINE: {run.engine_label.toUpperCase()} · PLAN: {run.plan.toUpperCase()}
            </p>
            <p>Every claim will be re-checked against the retrieved source before the verdict is sealed.</p>
          </div>
        </section>

        <aside className="coverage-panel">
          <div className="coverage-title">
            <span>LIVE EVIDENCE COVERAGE</span>
            <Mark tone={evidenceCount > 0 ? 'support' : 'warning'}>
              {evidenceCount} KEPT
            </Mark>
          </div>
          {evidenceCount === 0 ? (
            <p className="section-intro">
              Evidence appears here as soon as it is retrieved and kept — sources are being searched now.
            </p>
          ) : (
            <>
              {shown.map((e) => {
                const relevancePct = Math.round((e.relevance ?? 0) * 100);
                return (
                  <div className="live-source" key={e.id}>
                    <div>
                      <b>{e.source_label}</b>
                      <Mark tone="research">{e.code}</Mark>
                    </div>
                    <div className="live-source-bar" aria-hidden>
                      <i style={{ width: `${relevancePct}%` }} />
                    </div>
                    <small>
                      {relevancePct}% RELEVANCE · {e.title.length > 90 ? `${e.title.slice(0, 90)}…` : e.title}
                    </small>
                  </div>
                );
              })}
              {evidenceCount > shown.length ? (
                <p className="proceedings-note">…and {evidenceCount - shown.length} more once the hearing is sealed.</p>
              ) : null}
            </>
          )}

          <div className="proceedings-actions">
            <span>
              If the hearing fails or is cancelled, the audit credit is refunded automatically.
            </span>
            {!confirmCancel ? (
              <button
                type="button"
                className="button button-quiet"
                onClick={() => setConfirmCancel(true)}
                disabled={cancelling || opening}
              >
                <Ban size={14} aria-hidden /> Cancel hearing
              </button>
            ) : (
              <>
                <button type="button" className="button" onClick={cancel} disabled={cancelling}>
                  {cancelling ? <Spinner className="h-3.5 w-3.5" /> : <Ban size={14} aria-hidden />}
                  {cancelling ? 'Cancelling…' : 'Yes, cancel'}
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setConfirmCancel(false)}
                  disabled={cancelling}
                >
                  Keep waiting
                </button>
              </>
            )}
          </div>
          {cancelError ? (
            <p className="auth-error" role="alert">
              {cancelError}
            </p>
          ) : null}
          {opening ? (
            <p className="proceedings-note">
              <Spinner className="h-3 w-3" /> The verdict is sealed — opening the report…
            </p>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
