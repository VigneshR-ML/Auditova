'use client';

// Founder grilling workbench for /app/new. Voice-first pitch intake (browser-
// local Moonshine dictation) → frontier-batched decision rounds with one
// dynamic follow-up per vague answer → Validated Idea Brief review → file the
// case and optionally open the hearing. State comes from the /api/grill routes.

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client';
import { briefToCaseInput } from '@/lib/grilling/brief';
import type {
  CaseRecord,
  GrillAnswerRecord,
  GrillQuestion,
  GrillRoundRecord,
  GrillSessionView,
  IdeaBrief,
  RunRecord,
} from '@/lib/types';
import { MicButton } from '@/components/stt/MicButton';

export interface GrillQuota {
  planName: string;
  auditsRemaining: number;
  auditsLimit: number;
  canRunAudit: boolean;
  maxActiveCases: number;
  activeCases: number;
  maxLinks: number;
}

interface GrillWorkbenchProps {
  quota: GrillQuota;
  initialSessionId?: string;
  startFresh?: boolean;
}

interface FiledResponse {
  case: CaseRecord;
  run: RunRecord | null;
  session: GrillSessionView;
  already_filed: boolean;
  hearing_error?: string;
}

const STORAGE_KEY = 'auditova:grill-session';
const MIN_IDEA = 20;
const MAX_IDEA = 4000;
const MAX_ANSWER = 4000;
const PITCH_PREVIEW = 360;

// ── Browser-local session persistence (refresh-safe, no server round-trip) ──

function storedSessionId(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function rememberSession(id: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    /* private mode or storage disabled — the URL param still restores */
  }
  const url = new URL(window.location.href);
  url.searchParams.delete('manual');
  url.searchParams.set('session', id);
  window.history.replaceState(null, '', url.toString());
}

function forgetSession(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  const url = new URL(window.location.href);
  url.searchParams.delete('session');
  window.history.replaceState(null, '', url.toString());
}

// ── Small presentational helpers ─────────────────────────────────────────────

function RichText({ text }: { text: string }) {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
  return (
    <>
      {parts.map((part, index) =>
        part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
          <strong key={index}>{part.slice(2, -2)}</strong>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}

function PageHead({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="app-page-header">
      <div>
        <span className="figure-label">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions ? <div className="page-header-actions">{actions}</div> : null}
    </div>
  );
}

function Steps({ current }: { current: 1 | 2 | 3 }) {
  const cls = (n: number) => (n < current ? 'done' : n === current ? 'current' : '');
  return (
    <div className="case-steps" aria-label="Filing progress">
      <span className={cls(1)}>
        <b>01</b> THE PITCH
      </span>
      <i />
      <span className={cls(2)}>
        <b>02</b> FOUNDER GRILL
      </span>
      <i />
      <span className={cls(3)}>
        <b>03</b> VALIDATED BRIEF &amp; HEARING
      </span>
    </div>
  );
}

function QuestionCard({
  question,
  index,
  value,
  onChange,
  disabled,
}: {
  question: GrillQuestion;
  index: number;
  value: string;
  onChange: (next: string) => void;
  disabled: boolean;
}) {
  const accepted = value.trim().toLowerCase() === 'yes';
  const titleId = `grill-q-${question.id}-title`;
  const inputId = `grill-answer-${question.id}`;
  return (
    <section className="grill-question" aria-labelledby={titleId}>
      <div className="grill-question-head">
        <span>QUESTION {String(index + 1).padStart(2, '0')}</span>
        {accepted ? <span className="grill-answer-state">✓ Recommendation accepted</span> : null}
      </div>
      <h2 id={titleId}>{question.title}</h2>
      <p className="grill-question-body">
        <RichText text={question.body} />
      </p>
      <div className="grill-recommend">
        <span>➡️ RECOMMENDED ANSWER</span>
        <p>{question.recommended}</p>
        <div className="grill-recommend-actions">
          {accepted ? (
            <>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => onChange('')}
                disabled={disabled}
              >
                Write my own answer
              </button>
              <small>Recorded as “yes” — the recommendation above will be used for this branch.</small>
            </>
          ) : (
            <>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => onChange('yes')}
                disabled={disabled}
              >
                Use recommended answer
              </button>
              <small>Sets this answer to “yes”, or replace it with your own below.</small>
            </>
          )}
        </div>
      </div>
      <div className="grill-answer">
        <label htmlFor={inputId}>Your answer</label>
        <div className="stt-field">
          <textarea
            id={inputId}
            value={value}
            onChange={(event) => onChange(event.target.value.slice(0, MAX_ANSWER))}
            rows={3}
            maxLength={MAX_ANSWER}
            placeholder="Answer in your own words — or type yes to accept the recommendation."
            disabled={disabled}
          />
          <MicButton
            value={value}
            onChange={onChange}
            disabled={disabled}
            maxLength={MAX_ANSWER}
            label={`Dictate answer: ${question.title}`}
          />
        </div>
        <small className="grill-field-foot">
          Blank answers are treated as “not sure” and receive one follow-up question.
        </small>
      </div>
    </section>
  );
}

function HistoryAnswer({ record }: { record?: GrillAnswerRecord }) {
  if (!record) return <>Not recorded.</>;
  if (record.unresolved) {
    return (
      <>
        Answered “{record.answer}”. Recorded as an unresolved assumption: {record.resolved_value}
      </>
    );
  }
  if (record.accepted_recommendation) return <>Accepted recommendation: {record.resolved_value}</>;
  return <>{record.answer}</>;
}

function RoundHistory({ rounds }: { rounds: GrillRoundRecord[] }) {
  const completed = rounds.filter((round) => round.answers !== null);
  if (completed.length === 0) return null;
  return (
    <details className="grill-history">
      <summary>
        ROUND HISTORY · {completed.length} COMPLETED ROUND{completed.length === 1 ? '' : 'S'}
      </summary>
      {completed.map((round) => (
        <div className="grill-history-round" key={round.round}>
          <span>
            ROUND {round.round} · {round.questions.length} QUESTION{round.questions.length === 1 ? '' : 'S'}
          </span>
          <dl className="grill-history-qa">
            {round.questions.map((question) => (
              <div key={question.id}>
                <dt>{question.title}</dt>
                <dd>
                  <HistoryAnswer record={round.answers?.[question.id]} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
      ))}
    </details>
  );
}

function BriefGrid({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <div className="brief-grid-document">
      {items.map((item) => (
        <div key={item.label}>
          <span>{item.label}</span>
          {typeof item.value === 'string' ? <p>{item.value}</p> : item.value}
        </div>
      ))}
    </div>
  );
}

function BriefSection({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="document-section">
      <div className="document-section-title">
        <span>{eyebrow}</span>
        <h2>{title}</h2>
      </div>
      {children}
    </div>
  );
}

// ── The workbench ────────────────────────────────────────────────────────────

export function GrillWorkbench({ quota, initialSessionId, startFresh = false }: GrillWorkbenchProps) {
  const router = useRouter();
  const [restoring, setRestoring] = useState(Boolean(initialSessionId));
  const [session, setSession] = useState<GrillSessionView | null>(null);
  const [idea, setIdea] = useState('');
  const [starting, setStarting] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [abandoning, setAbandoning] = useState(false);
  const [filing, setFiling] = useState<'hearing' | 'case' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const bootedRef = useRef(false);

  // Restore an in-flight or completed-but-unfiled session from ?session= or
  // the last visit stored in this browser.
  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    const target = startFresh ? null : initialSessionId || storedSessionId();
    if (!target) return;
    let alive = true;
    const controller = new AbortController();
    let timedOut = false;
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
      forgetSession();
      if (alive) {
        setSession(null);
        setRestoring(false);
        setError('The saved grill session could not be restored. Start a fresh grill below.');
      }
    }, 6_000);
    (async () => {
      if (!initialSessionId) setRestoring(true);
      try {
        const res = await apiFetch<{ session: GrillSessionView }>(`/api/grill/${target}`, {
          signal: controller.signal,
        });
        if (!alive || timedOut) return;
        if (res.session.status === 'abandoned') {
          forgetSession();
        } else {
          setSession(res.session);
          setIdea(res.session.idea_text);
          rememberSession(res.session.id);
        }
      } catch {
        if (alive) forgetSession();
      } finally {
        window.clearTimeout(timeout);
        if (alive) setRestoring(false);
      }
    })();
    return () => {
      alive = false;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [initialSessionId, startFresh]);

  const startGrill = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (starting) return;
      const text = idea.trim();
      if (text.length < MIN_IDEA) {
        setError(`Describe the idea in at least ${MIN_IDEA} characters so the grill has something to work with.`);
        return;
      }
      setError(null);
      setStarting(true);
      try {
        const res = await apiFetch<{ session: GrillSessionView }>('/api/grill', {
          method: 'POST',
          body: { idea: text },
        });
        setSession(res.session);
        setAnswers({});
        setFileError(null);
        rememberSession(res.session.id);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setStarting(false);
      }
    },
    [idea, starting],
  );

  const refreshSession = useCallback(async (id: string) => {
    try {
      const res = await apiFetch<{ session: GrillSessionView }>(`/api/grill/${id}`);
      if (res.session.status === 'abandoned') {
        forgetSession();
        setSession(null);
        return;
      }
      setSession(res.session);
    } catch {
      /* keep whatever is on screen */
    }
  }, []);

  const submitAnswers = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!session || !session.current_round || submitting) return;
      const round = session.current_round;
      const payload: Record<string, string> = {};
      for (const question of round.questions) {
        const value = (answers[question.id] ?? '').trim();
        if (value) payload[question.id] = value.slice(0, MAX_ANSWER);
      }
      if (Object.keys(payload).length === 0) {
        setError('Answer at least one question — even if only to say “not sure”.');
        return;
      }
      setError(null);
      setSubmitting(true);
      try {
        const res = await apiFetch<{ session: GrillSessionView }>(`/api/grill/${session.id}/answers`, {
          method: 'POST',
          body: { answers: payload },
        });
        setSession(res.session);
        setAnswers({});
        setFileError(null);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 409) {
          setError(errorMessage(err));
          await refreshSession(session.id);
        } else {
          setError(errorMessage(err));
        }
      } finally {
        setSubmitting(false);
      }
    },
    [answers, refreshSession, session, submitting],
  );

  const abandon = useCallback(async () => {
    if (!session || abandoning) return;
    const confirmed =
      typeof window === 'undefined' ||
      window.confirm('Abandon this grilling session? Your answers will be discarded.');
    if (!confirmed) return;
    setAbandoning(true);
    setError(null);
    try {
      await apiFetch(`/api/grill/${session.id}/abandon`, { method: 'POST' });
    } catch {
      /* already gone is fine */
    }
    const pitch = session.idea_text;
    forgetSession();
    setSession(null);
    setAnswers({});
    setIdea(pitch);
    setFileError(null);
    setAbandoning(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [abandoning, session]);

  const startOver = useCallback(() => {
    const pitch = session?.idea_text ?? '';
    forgetSession();
    setSession(null);
    setAnswers({});
    setIdea(pitch);
    setFileError(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [session]);

  const fileCase = useCallback(
    async (startHearing: boolean) => {
      if (!session || filing) return;
      setFiling(startHearing ? 'hearing' : 'case');
      setFileError(null);
      try {
        const res = await apiFetch<FiledResponse>(`/api/grill/${session.id}/case`, {
          method: 'POST',
          body: { start_hearing: startHearing },
        });
        setSession(res.session);
        forgetSession();
        if (res.run?.id) {
          router.push(`/app/runs/${res.run.id}`);
          router.refresh();
          return;
        }
        if (res.hearing_error) {
          router.push(`/app/cases/${res.case.id}?audit_error=${encodeURIComponent(res.hearing_error)}`);
          router.refresh();
          return;
        }
        router.push(`/app/cases/${res.case.id}`);
        router.refresh();
      } catch (err) {
        setFileError(errorMessage(err));
        setFiling(null);
      }
    },
    [filing, router, session],
  );

  // ── Restoring ──────────────────────────────────────────────────────────────
  if (restoring) {
    return (
      <div className="app-page new-case-page">
        <div className="empty-state">
          <b>Restoring your grill session…</b>
          <p>Loading the decision tree and open questions from your last visit.</p>
        </div>
      </div>
    );
  }

  // ── Intake: the pitch ──────────────────────────────────────────────────────
  if (!session) {
    return (
      <div className="app-page new-case-page">
        <PageHead
          eyebrow="OPEN NEW CASE / FOUNDER GRILL"
          title="Put an idea on the stand."
          description="Pitch it the way you would to an investor. Auditova maps the pitch into a decision tree of unvalidated assumptions and grills you branch by branch until every decision is settled — then compiles the Validated Idea Brief that the evidence search runs on."
          actions={
            <Link href="/app/new?manual=1" className="button button-secondary">
              File manually instead
            </Link>
          }
        />
        <Steps current={1} />
        <form className="case-form" onSubmit={startGrill} noValidate>
          <div className="intake-layout">
            <section className="form-section intake-brief">
              <span>01 / THE PITCH</span>
              <h2>Describe the idea in your own words.</h2>
              <div className="form-grid">
                <div className="wide grill-field">
                  <label htmlFor="grill-idea">The idea, in your own words</label>
                  <div className="stt-field">
                    <textarea
                      id="grill-idea"
                      value={idea}
                      onChange={(event) => {
                        setIdea(event.target.value.slice(0, MAX_IDEA));
                        if (error) setError(null);
                      }}
                      rows={7}
                      maxLength={MAX_IDEA}
                      placeholder="Who is it for, what acute pain do they feel today, what do they do instead, what are you building, and what do you charge? Speak or type — rambling is fine, the grill will sort it out."
                      disabled={starting}
                    />
                    <MicButton
                      value={idea}
                      onChange={(next) => {
                        setIdea(next.slice(0, MAX_IDEA));
                        if (error) setError(null);
                      }}
                      disabled={starting}
                      maxLength={MAX_IDEA}
                      label="Dictate your idea"
                    />
                  </div>
                  <div className="grill-field-foot">
                    <small>
                      Voice is transcribed locally in your browser with Moonshine — audio never leaves this device.
                    </small>
                    <span className="grill-count">
                      {idea.length}/{MAX_IDEA}
                    </span>
                  </div>
                </div>
              </div>
            </section>
            <section className="form-section intake-scope">
              <span>02 / THE GRILL</span>
              <h2>How your pitch gets grilled.</h2>
              <ol className="grill-scope-list">
                <li>
                  <b>1</b>
                  <div>
                    <strong>Map the pitch</strong>
                    <span>
                      Every core assumption — ICP, pain, workaround, pricing, competitors, distribution, risks and
                      claims — becomes a branch in a decision tree.
                    </span>
                  </div>
                </li>
                <li>
                  <b>2</b>
                  <div>
                    <strong>Grill the frontier</strong>
                    <span>
                      Each round asks every open branch whose prerequisites are settled. Answer in your own words, or
                      reply yes to accept a recommendation. There is no fixed question cap.
                    </span>
                  </div>
                </li>
                <li>
                  <b>3</b>
                  <div>
                    <strong>One follow-up, then honesty</strong>
                    <span>
                      A vague answer earns a single follow-up question. If it is still thin, the assumption is marked
                      unresolved and carried into the brief as a risk — never silently guessed.
                    </span>
                  </div>
                </li>
                <li>
                  <b>4</b>
                  <div>
                    <strong>Compile the Validated Idea Brief</strong>
                    <span>
                      When no branches remain, settled answers become the brief. The evidence search never reads your
                      raw pitch — only the brief.
                    </span>
                  </div>
                </li>
              </ol>
              <dl className="grill-quota">
                <div>
                  <dt>PLAN</dt>
                  <dd>{quota.planName}</dd>
                </div>
                <div>
                  <dt>AUDITS LEFT</dt>
                  <dd>
                    {quota.auditsRemaining} of {quota.auditsLimit}
                  </dd>
                </div>
                <div>
                  <dt>ACTIVE CASE SLOTS</dt>
                  <dd>
                    {Math.max(0, quota.maxActiveCases - quota.activeCases)} free of {quota.maxActiveCases}
                  </dd>
                </div>
                <div>
                  <dt>SOURCE LINKS</dt>
                  <dd>Up to {quota.maxLinks} from your pitch</dd>
                </div>
              </dl>
            </section>
          </div>
          {error ? (
            <p className="auth-error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="form-actions">
            <Link href="/app" className="button button-secondary">
              Cancel
            </Link>
            <button type="submit" className="button" disabled={starting}>
              {starting ? 'Mapping the decision tree…' : 'Start the grill →'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  // ── Brief review: every branch is settled ──────────────────────────────────
  if (session.status === 'complete' && session.brief) {
    const brief: IdeaBrief = session.brief;
    const preview = briefToCaseInput(brief, session.idea_text);
    return (
      <div className="app-page new-case-page">
        <PageHead
          eyebrow="FOUNDER GRILL / VALIDATED IDEA BRIEF"
          title={session.case_id ? 'Filed. The brief is on the record.' : 'The brief is compiled. Now it faces evidence.'}
          description="This Validated Idea Brief — not your raw pitch — is what the retrieval pipeline decomposes into facet queries. File it as a case to keep it on the docket and open the hearing."
        />
        <Steps current={3} />
        <div className="preflight-layout">
          <div>
            <div className="preflight-summary">
              <div>
                <span>CASE DRAFT</span>
                <h2>{preview.title}</h2>
                <p>
                  {preview.stage.toUpperCase()} · {preview.geography.toUpperCase()} · VALIDATED BRIEF
                </p>
              </div>
              <span className="mark mark-research">GRILLED</span>
            </div>
            <section className="report-document grill-brief" aria-label="Validated Idea Brief">
              <BriefSection eyebrow="SECTION 01 / WHAT WAS SETTLED" title="Validated Idea Brief">
                <BriefGrid
                  items={[
                    { label: 'ICP', value: brief.icp },
                    { label: 'PROBLEM', value: brief.problem },
                    { label: 'CURRENT WORKAROUND', value: brief.current_workaround },
                    { label: 'SOLUTION', value: brief.solution },
                    { label: 'PRICING', value: brief.pricing },
                    {
                      label: 'COMPETITORS',
                      value: brief.competitors.length ? brief.competitors.join('; ') : 'None named',
                    },
                    { label: 'DISTRIBUTION', value: brief.distribution },
                    { label: 'STAGE & GEOGRAPHY', value: `${brief.stage} · ${brief.geography}` },
                    { label: 'FOUNDER ADVANTAGE', value: brief.founder_advantage },
                    { label: 'RISKIEST ASSUMPTION', value: brief.riskiest_assumption || 'Not stated' },
                    { label: 'WILLINGNESS-TO-PAY EVIDENCE', value: brief.wtp_evidence || 'Not stated' },
                    { label: 'RETENTION', value: brief.retention || 'Not stated' },
                  ]}
                />
              </BriefSection>
              <BriefSection eyebrow="SECTION 02 / CLAIMS THE EVIDENCE MUST TEST" title="Key claims & risks">
                <BriefGrid
                  items={[
                    {
                      label: 'KEY CLAIMS',
                      value:
                        brief.key_claims.length > 0 ? (
                          <ol className="grill-brief-list">
                            {brief.key_claims.map((claim, index) => (
                              <li key={index}>{claim}</li>
                            ))}
                          </ol>
                        ) : (
                          <p>No key claims were recorded.</p>
                        ),
                    },
                    {
                      label: 'RISKS',
                      value:
                        brief.risks.length > 0 ? (
                          <ul className="grill-brief-list">
                            {brief.risks.map((risk, index) => (
                              <li key={index}>{risk}</li>
                            ))}
                          </ul>
                        ) : (
                          <p>No specific risks were recorded.</p>
                        ),
                    },
                  ]}
                />
                {brief.unresolved.length > 0 ? (
                  <div className="unknown-panel">
                    <b>!</b>
                    <div>
                      <span className="figure-label">UNRESOLVED ASSUMPTIONS CARRIED FORWARD</span>
                      <ul className="grill-brief-list">
                        {brief.unresolved.map((item, index) => (
                          <li key={index}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                ) : null}
              </BriefSection>
            </section>
          </div>
          <aside className="preflight-aside grill-file-aside">
            <span>BEFORE PROCEEDINGS</span>
            <dl>
              <div>
                <dt>PLAN</dt>
                <dd>{quota.planName.toUpperCase()}</dd>
              </div>
              <div>
                <dt>AUDITS REMAINING</dt>
                <dd>
                  {quota.auditsRemaining} OF {quota.auditsLimit}
                </dd>
              </div>
              <div>
                <dt>ACTIVE CASE SLOTS</dt>
                <dd>
                  {Math.max(0, quota.maxActiveCases - quota.activeCases)} FREE OF {quota.maxActiveCases}
                </dd>
              </div>
              <div>
                <dt>SOURCE LINKS</dt>
                <dd>UP TO {quota.maxLinks} FROM PITCH</dd>
              </div>
              <div>
                <dt>RELEVANCE FLOOR</dt>
                <dd>≥ 0.70</dd>
              </div>
            </dl>
            {session.case_id ? (
              <>
                <p className="auth-notice" role="status">
                  This grilling session has already been filed as a case.
                </p>
                <div className="preflight-actions">
                  <Link href={`/app/cases/${session.case_id}`} className="button">
                    Open the case file
                  </Link>
                  <Link href="/app" className="button button-secondary">
                    Back to docket
                  </Link>
                </div>
              </>
            ) : (
              <>
                {fileError ? (
                  <p className="auth-error" role="alert">
                    {fileError}
                  </p>
                ) : null}
                {!quota.canRunAudit ? (
                  <p className="auth-notice" role="status">
                    No audit runs remain on your {quota.planName} plan this period. You can still file the case and open
                    a hearing later, or compare plans for more runs.
                  </p>
                ) : null}
                <div className="preflight-actions">
                  {quota.canRunAudit ? (
                    <button
                      type="button"
                      className="button"
                      onClick={() => fileCase(true)}
                      disabled={filing !== null}
                    >
                      {filing === 'hearing' ? 'Filing & opening hearing…' : 'File case & open hearing'}
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className={`button${quota.canRunAudit ? ' button-secondary' : ''}`}
                    onClick={() => fileCase(false)}
                    disabled={filing !== null}
                  >
                    {filing === 'case' ? 'Filing case…' : quota.canRunAudit ? 'File without a hearing' : 'File case'}
                  </button>
                  <Link href="/app/billing" className="button button-quiet">
                    Compare plans
                  </Link>
                </div>
                <small>
                  Filing creates the case from this brief. Opening the hearing runs the retrieval pipeline now: the
                  brief is decomposed into facet queries, full pages are scraped, and only sources scoring at least
                  0.70 against this brief survive to the report.
                </small>
                <div className="grill-file-links">
                  <button type="button" className="button button-quiet" onClick={startOver} disabled={filing !== null}>
                    Start a different grill
                  </button>
                </div>
              </>
            )}
          </aside>
        </div>
      </div>
    );
  }

  // ── Grilling: answer the open frontier round ───────────────────────────────
  const openRound = session.current_round;
  if (!openRound) {
    return (
      <div className="app-page new-case-page">
        <div className="empty-state">
          <b>This grilling session has no open round.</b>
          <p>Start a new grill to put another idea on the stand.</p>
          <button type="button" className="button" onClick={startOver}>
            Start a new grill
          </button>
        </div>
      </div>
    );
  }
  const answeredCount = openRound.questions.filter((question) => (answers[question.id] ?? '').trim().length > 0).length;
  const blankCount = openRound.questions.length - answeredCount;
  const pitch = session.idea_text;
  const longPitch = pitch.length > PITCH_PREVIEW;

  return (
    <div className="app-page new-case-page">
      <PageHead
        eyebrow={`FOUNDER GRILL / ROUND ${openRound.round}`}
        title="Every assumption gets a hearing."
        description="Answer each open question below in your own words, or reply yes to accept the recommendation. Be concrete: vague answers trigger one follow-up question."
      />
      <Steps current={2} />
      <div className="intake-layout">
        <form className="case-form" onSubmit={submitAnswers} noValidate>
          <div className="grill-pitch">
            <span>THE PITCH BEING GRILLED</span>
            <p>{longPitch ? `${pitch.slice(0, PITCH_PREVIEW).trimEnd()}…` : pitch}</p>
            {longPitch ? (
              <details>
                <summary>Show the full pitch</summary>
                <p>{pitch}</p>
              </details>
            ) : null}
            <div className="grill-session-meta">
              <span>
                ROUND <b>{openRound.round}</b>
              </span>
              <span>
                <b>{openRound.questions.length}</b> open question{openRound.questions.length === 1 ? '' : 's'}
              </span>
              <span>
                <b>
                  {session.progress.resolved} / {session.progress.total}
                </b>{' '}
                decisions settled
              </span>
            </div>
          </div>
          {openRound.questions.map((question, index) => (
            <QuestionCard
              key={question.id}
              question={question}
              index={index}
              value={answers[question.id] ?? ''}
              onChange={(next) => {
                setAnswers((prev) => ({ ...prev, [question.id]: next }));
                if (error) setError(null);
              }}
              disabled={submitting}
            />
          ))}
          {error ? (
            <p className="auth-error" role="alert">
              {error}
            </p>
          ) : null}
          {blankCount > 0 ? (
            <p className="grill-note">
              {blankCount} of {openRound.questions.length} question{openRound.questions.length === 1 ? '' : 's'} left
              blank will be treated as “not sure” and get one follow-up question.
            </p>
          ) : (
            <p className="grill-note">All open questions have an answer. Submit the round to settle them.</p>
          )}
          <div className="form-actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={abandon}
              disabled={abandoning || submitting}
            >
              {abandoning ? 'Abandoning…' : 'Abandon session'}
            </button>
            <button type="submit" className="button" disabled={submitting || answeredCount === 0}>
              {submitting ? 'Recording answers…' : `Submit round ${openRound.round} →`}
            </button>
          </div>
          <RoundHistory rounds={session.rounds} />
        </form>
        <aside className="grill-aside">
          <span>THE DECISION TREE</span>
          <div className="grill-progress">
            <b>{session.progress.resolved}</b>
            <small>of {session.progress.total} decision nodes settled</small>
          </div>
          <div>
            <strong>No fixed question cap</strong>
            <p>
              The grill keeps opening rounds until every reachable branch of the tree is resolved. Core branches unlock
              as their prerequisites settle; follow-up questions add rounds only when an answer is too thin to
              research.
            </p>
          </div>
          <div>
            <strong>Vague answers get one follow-up</strong>
            <p>
              “Not sure” or a four-word answer triggers a single clarifying question. If that stays vague, the
              assumption is recorded as unresolved rather than silently guessed.
            </p>
          </div>
          <div>
            <strong>Recommendations are inferences</strong>
            <p>
              Suggested answers are inferred from your pitch. Accept them only when they are true for your business —
              they become claims the evidence must support.
            </p>
          </div>
          <small>
            Your answers stay attached to this session until you file the brief or abandon the grill. Dictated audio is
            transcribed on this device and never uploaded.
          </small>
        </aside>
      </div>
    </div>
  );
}
