'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  CircleAlert,
  Clock,
  Database,
  Gavel,
  LoaderCircle,
  RotateCcw,
  Scale,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client';
import type { RunPayload } from '@/lib/run-service';
import type { RunRecord } from '@/lib/types';

function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return <LoaderCircle className={`${className} animate-spin`} aria-hidden />;
}

function StepIcon({ state }: { state: 'done' | 'active' | 'pending' }) {
  if (state === 'done') {
    return (
      <span className="flex h-6 w-6 items-center justify-center rounded-full bg-forest text-parchment-light">
        <Check className="h-3.5 w-3.5" aria-hidden />
      </span>
    );
  }
  if (state === 'active') {
    return (
      <span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-brass bg-brass/[0.14] text-brass-dark">
        <LoaderCircle className="h-3.5 w-3.5 animate-spin" aria-hidden />
      </span>
    );
  }
  return <span className="flex h-6 w-6 items-center justify-center rounded-full border border-rule bg-parchment text-[10px] text-ink-muted">·</span>;
}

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

  // ── Failed / cancelled panel ───────────────────────────────────────────────
  if (run.status === 'failed' || run.status === 'cancelled') {
    const failed = run.status === 'failed';
    return (
      <div className="container-page max-w-3xl py-10 sm:py-14">
        <Link href={`/app/cases/${run.case_id}`} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-oxblood">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to case
        </Link>
        <div className="card mt-6 p-6 sm:p-9">
          <span
            className={`flex h-11 w-11 items-center justify-center rounded-full ${
              failed ? 'bg-oxblood/[0.08] text-oxblood' : 'bg-ink/[0.05] text-ink-muted'
            }`}
          >
            {failed ? <TriangleAlert className="h-5 w-5" aria-hidden /> : <Ban className="h-5 w-5" aria-hidden />}
          </span>
          <p className={`docket mt-5 ${failed ? 'text-oxblood' : 'text-ink-muted'}`}>
            Hearing {failed ? 'could not finish' : 'cancelled'} · v{run.version}
          </p>
          <h1 className="mt-1.5 text-[1.8rem] leading-tight sm:text-[2.1rem]">
            {failed ? 'The court could not complete this hearing.' : 'This hearing was cancelled.'}
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
            {failed
              ? run.error || 'A step in the pipeline failed repeatedly and the hearing was stopped.'
              : 'No verdict was sealed. Nothing from this attempt counts against your audit allowance.'}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            Your audit credit for this hearing was refunded automatically. You can open a fresh hearing on the same
            filing — sealed reports from earlier versions are untouched.
          </p>

          {retryError && (
            <div role="alert" className="mt-4 rounded-[3px] border border-oxblood/30 bg-oxblood/[0.06] px-3.5 py-2.5 text-sm text-oxblood">
              {retryError}
            </div>
          )}

          <div className="mt-6 flex flex-wrap gap-3 border-t border-rule pt-6">
            <button type="button" onClick={startAgain} disabled={retrying} className="btn btn-primary">
              {retrying ? <Spinner /> : <RotateCcw className="h-4 w-4" aria-hidden />}
              {retrying ? 'Opening hearing…' : 'Open a new hearing'}
            </button>
            <Link href={`/app/cases/${run.case_id}`} className="btn btn-outline">
              Back to case file
            </Link>
          </div>
          <details className="mt-5 text-xs text-ink-muted">
            <summary className="cursor-pointer select-none font-medium hover:text-ink">Hearing details</summary>
            <p className="mt-2 break-words">
              Run {run.id} · v{run.version} · {run.engine_label} · opened{' '}
              {new Date(run.created_at).toLocaleString('en-US')}
            </p>
          </details>
        </div>
      </div>
    );
  }

  const steps = run.steps ?? [];
  const total = steps.length || 1;
  const doneCount = Math.min(run.step_index, total);
  const progress = run.status === 'completed' ? 100 : Math.max(2, Math.min(99, run.progress || Math.round((doneCount / total) * 100)));
  const activeStep = steps[Math.min(run.step_index, total - 1)];
  const evidenceCount = evidence.length;
  const queries = run.usage?.queries ?? 0;
  const usageEvidence = run.usage?.evidence_docs ?? 0;

  return (
    <div className="container-page max-w-5xl py-8 sm:py-11">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={`/app/cases/${run.case_id}`} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-oxblood">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to case
        </Link>
        <span className="docket text-brass-dark">
          Docket {run.id.slice(0, 8)} · Hearing v{run.version}
        </span>
      </div>

      {/* Heading */}
      <header className="relative mt-5 overflow-hidden rounded-[5px] bg-court px-5 py-8 text-parchment shadow-lift sm:px-9 sm:py-10">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.2]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 90% -10%, #d3b06a 0, transparent 42%), radial-gradient(circle at -5% 115%, #8a1c1c 0, transparent 48%)',
          }}
        />
        <div className="relative">
          <p className="docket text-brass-light">The court is in session</p>
          <h1 className="mt-2 max-w-3xl font-display text-[1.9rem] font-semibold leading-[1.06] text-parchment sm:text-[2.5rem]">
            {run.title}
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-parchment/65">
            Live public evidence is being gathered, checked and argued. You can leave this page — the hearing keeps
            running on the server and resumes on its own if anything interrupts it.
          </p>

          <div className="mt-7">
            <div className="flex items-baseline justify-between gap-4">
              <p className="text-sm font-medium text-parchment">
                {run.status === 'queued' ? 'Queued — waiting for a free step' : activeStep ? `Step ${doneCount + 1} of ${total} · ${activeStep.label}` : 'Wrapping up'}
              </p>
              <span className="mono text-sm font-semibold text-brass-light">{progress}%</span>
            </div>
            <div className="mt-2.5 h-2 overflow-hidden rounded-full bg-parchment/15" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} aria-label="Hearing progress">
              <div className="h-full rounded-full bg-brass-light transition-[width] duration-700 ease-out" style={{ width: `${progress}%` }} />
            </div>
            <p className="mt-2.5 flex items-center gap-1.5 text-xs text-parchment/50">
              <Clock className="h-3.5 w-3.5" aria-hidden />
              Typically a minute or two on the rules engine; longer with an LLM and web search configured.
            </p>
          </div>
        </div>
      </header>

      {hint && (
        <div
          role="status"
          className={`mt-4 flex items-start gap-2 rounded-[4px] border px-4 py-3 text-sm ${
            fatal ? 'border-oxblood/30 bg-oxblood/[0.06] text-oxblood' : 'border-brass/40 bg-brass/[0.08] text-ink-soft'
          }`}
        >
          {fatal ? <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> : <LoaderCircle className="mt-0.5 h-4 w-4 shrink-0 animate-spin" aria-hidden />}
          <span>
            {hint}
            {fatal && (
              <>
                {' '}
                <Link href="/login" className="font-semibold underline underline-offset-2">
                  Sign in again
                </Link>
              </>
            )}
          </span>
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_1.1fr]">
        {/* Steps */}
        <section className="card p-5 sm:p-6" aria-label="Hearing steps">
          <div className="flex items-center justify-between">
            <p className="docket text-brass-dark">Order of proceedings</p>
            <span className="mono text-xs text-ink-muted">
              {doneCount}/{total} complete
            </span>
          </div>
          <ol className="mt-5 space-y-1">
            {steps.map((step, idx) => {
              const state: 'done' | 'active' | 'pending' = idx < run.step_index ? 'done' : idx === run.step_index ? 'active' : 'pending';
              return (
                <li
                  key={step.key}
                  className={`flex items-center gap-3 rounded-[4px] px-2.5 py-2.5 ${
                    state === 'active' ? 'bg-brass/[0.09]' : state === 'pending' ? 'opacity-60' : ''
                  }`}
                  aria-current={state === 'active' ? 'step' : undefined}
                >
                  <StepIcon state={state} />
                  <div className="min-w-0 flex-1">
                    <p className={`text-sm leading-snug ${state === 'active' ? 'font-semibold text-ink' : 'text-ink-soft'}`}>{step.label}</p>
                  </div>
                  {state === 'active' && <span className="docket-sm shrink-0 text-brass-dark">In progress</span>}
                  {state === 'done' && <span className="docket-sm shrink-0 text-forest">Done</span>}
                </li>
              );
            })}
          </ol>
        </section>

        {/* Live stats + evidence */}
        <div className="space-y-4">
          <section className="card p-5 sm:p-6" aria-label="Live counters">
            <p className="docket text-brass-dark">Live from the court</p>
            <dl className="mt-4 grid grid-cols-3 gap-3">
              <div className="rounded-[4px] border border-rule bg-parchment/60 p-3.5">
                <dt className="docket-sm text-ink-muted">Evidence kept</dt>
                <dd className="mt-1.5 font-display text-3xl font-semibold leading-none">{evidenceCount || usageEvidence}</dd>
              </div>
              <div className="rounded-[4px] border border-rule bg-parchment/60 p-3.5">
                <dt className="docket-sm text-ink-muted">Searches run</dt>
                <dd className="mt-1.5 font-display text-3xl font-semibold leading-none">{queries}</dd>
              </div>
              <div className="rounded-[4px] border border-rule bg-parchment/60 p-3.5">
                <dt className="docket-sm text-ink-muted">Debate rounds</dt>
                <dd className="mt-1.5 font-display text-3xl font-semibold leading-none">{run.budget?.debateRounds ?? 1}</dd>
              </div>
            </dl>
            <ul className="mt-4 space-y-2 text-xs leading-relaxed text-ink-muted">
              <li className="flex items-start gap-2">
                <Database className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>
                  Engine: <span className="font-medium text-ink-soft">{run.engine_label}</span> · Plan:{' '}
                  <span className="font-medium text-ink-soft">{run.plan}</span>
                </span>
              </li>
              <li className="flex items-start gap-2">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>Every claim will be re-checked against the retrieved source before the verdict is sealed.</span>
              </li>
              <li className="flex items-start gap-2">
                <Gavel className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                <span>If the hearing fails or is cancelled, the audit credit is refunded automatically.</span>
              </li>
            </ul>
          </section>

          <section className="card p-5 sm:p-6" aria-label="Evidence gathered so far">
            <div className="flex items-center justify-between gap-3">
              <p className="docket text-brass-dark">Evidence gathered so far</p>
              {evidenceCount > 0 && <span className="mono text-xs text-ink-muted">{evidenceCount} doc{evidenceCount === 1 ? '' : 's'}</span>}
            </div>
            {evidenceCount === 0 ? (
              <div className="mt-4 rounded-[4px] border border-dashed border-rule p-5 text-center">
                <Scale className="mx-auto h-5 w-5 text-ink-muted" aria-hidden />
                <p className="mt-2 text-sm text-ink-muted">
                  {doneCount < 2
                    ? 'The court is still reading the filing. Evidence appears here as soon as it is retrieved.'
                    : 'No documents have been retained yet — sources are being searched.'}
                </p>
              </div>
            ) : (
              <ul className="mt-3.5 max-h-72 space-y-2 overflow-y-auto pr-1">
                {evidence.slice(0, 12).map((e) => (
                  <li key={e.id} className="rounded-[4px] border border-rule bg-parchment/60 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="mono rounded-[3px] bg-ink px-1.5 py-0.5 text-[10px] font-semibold text-parchment">{e.code}</span>
                      <span className="pill">{e.source_label}</span>
                      <span className="mono ml-auto text-[10px] text-ink-muted">{Math.round((e.relevance ?? 0) * 100)}% match</span>
                    </div>
                    <p className="mt-1.5 line-clamp-2 text-[13px] font-medium leading-snug text-ink">{e.title}</p>
                  </li>
                ))}
                {evidenceCount > 12 && (
                  <li className="pt-1 text-center text-xs text-ink-muted">…and {evidenceCount - 12} more once the hearing is sealed.</li>
                )}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Cancel */}
      <div className="mt-6 flex flex-col items-center gap-2">
        {!confirmCancel ? (
          <button
            type="button"
            onClick={() => setConfirmCancel(true)}
            disabled={cancelling || opening}
            className="btn btn-ghost btn-sm text-ink-muted hover:text-oxblood"
          >
            <Ban className="h-3.5 w-3.5" aria-hidden /> Cancel this hearing
          </button>
        ) : (
          <div className="card flex flex-col items-center gap-3 p-4 text-center">
            <p className="text-sm text-ink-soft">
              Stop this hearing? No verdict will be sealed and the audit credit is refunded.
            </p>
            <div className="flex items-center gap-2">
              <button type="button" onClick={cancel} disabled={cancelling} className="btn btn-primary btn-sm">
                {cancelling ? <Spinner className="h-3.5 w-3.5" /> : <Ban className="h-3.5 w-3.5" aria-hidden />}
                {cancelling ? 'Cancelling…' : 'Yes, cancel hearing'}
              </button>
              <button type="button" onClick={() => setConfirmCancel(false)} disabled={cancelling} className="btn btn-outline btn-sm">
                Keep waiting
              </button>
            </div>
            {cancelError && (
              <p role="alert" className="text-xs text-oxblood">
                {cancelError}
              </p>
            )}
          </div>
        )}
        {opening && (
          <p className="mt-2 flex items-center gap-2 text-sm text-ink-soft">
            <Spinner /> The verdict is sealed — opening the report…
          </p>
        )}
        <Link href="/app" className="mt-1 inline-flex items-center gap-1 text-xs text-ink-muted hover:text-oxblood">
          Leave and return to docket <ArrowRight className="h-3 w-3" aria-hidden />
        </Link>
      </div>
    </div>
  );
}
