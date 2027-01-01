// Shared helpers for integration tests. These run against a real Postgres
// database (auditova_test) with no external network access required.
import { randomUUID } from 'node:crypto';
import { execute, queryOne } from '@/lib/db';
import { hashPassword } from '@/lib/auth/password';
import { createSession } from '@/lib/auth/session';
import { buildSteps } from '@/lib/pipeline/steps';
import type { CaseInput, PlanId, ReportPayload } from '@/lib/types';
import { DOC_TEXT, EVIDENCE_ROWS, makeReport } from '../unit/fixtures';

export const PASSWORD = 'Correct-Horse-9472';
export const APP_ORIGIN = 'http://localhost:3000';

/** Mutable cookie jar read by the `next/headers` mock in route-level tests. */
export const cookieJar: { token: string | null } = { token: null };

export function authAs(token: string | null): void {
  cookieJar.token = token;
}

/** Wipe every application table. Call in beforeAll of each integration file. */
export async function resetDb(): Promise<void> {
  await execute(
    `truncate table
       users, sessions, auth_tokens, subscriptions, billing_customers, cases, audit_runs, audit_reports,
       evidence_documents, usage_events, email_outbox, product_events, webhook_events, rate_limits
     restart identity cascade`,
  );
}

export interface TestUser {
  id: string;
  email: string;
  name: string;
  password: string;
  token: string;
}

export async function createTestUser(
  overrides: { email?: string; name?: string; password?: string; verified?: boolean } = {},
): Promise<TestUser> {
  const email = overrides.email ?? `founder-${randomUUID().slice(0, 8)}@example.test`;
  const name = overrides.name ?? 'Test Founder';
  const password = overrides.password ?? PASSWORD;
  const passwordHash = await hashPassword(password);
  const row = await queryOne<{ id: string }>(
    `insert into users (email, name, password_hash, email_verified_at)
     values ($1, $2, $3, case when $4 then now() else null end)
     returning id`,
    [email, name, passwordHash, overrides.verified !== false],
  );
  const session = await createSession(row!.id);
  return { id: row!.id, email, name, password, token: session.token };
}

export interface SubscriptionOptions {
  status?: 'active' | 'trialing' | 'past_due' | 'canceled' | 'paused';
  periodStart?: Date | null;
  periodEnd?: Date | null;
  provider?: string | null;
}

export async function setSubscription(userId: string, plan: PlanId, opts: SubscriptionOptions = {}): Promise<void> {
  const status = opts.status ?? 'active';
  const start = opts.periodStart === undefined ? new Date(Date.now() - 24 * 60 * 60 * 1000) : opts.periodStart;
  const end = opts.periodEnd === undefined ? new Date(Date.now() + 29 * 24 * 60 * 60 * 1000) : opts.periodEnd;
  await execute(
    `insert into subscriptions (user_id, plan, status, billing_provider, current_period_start, current_period_end, cancel_at_period_end)
     values ($1, $2, $3, $4, $5, $6, false)
     on conflict (user_id) do update set
       plan = excluded.plan, status = excluded.status, billing_provider = excluded.billing_provider,
       current_period_start = excluded.current_period_start, current_period_end = excluded.current_period_end,
       updated_at = now()`,
    [
      userId,
      plan,
      status,
      opts.provider === undefined ? 'dev' : opts.provider,
      start ? start.toISOString() : null,
      end ? end.toISOString() : null,
    ],
  );
}

export function sampleCaseInput(overrides: Partial<CaseInput> = {}): CaseInput {
  return {
    title: 'LedgerLens',
    one_liner: 'Automated bookkeeping reconciliation for independent dental clinics',
    description:
      'Independent dental clinics reconcile insurance payments and clinic ledgers by hand in spreadsheets, which takes days each month and leads to missed payments.',
    customer: 'Independent dental clinic owners and office managers',
    business_model: 'B2B SaaS subscription',
    price_point: '$299/month per clinic',
    stage: 'Idea',
    geography: 'United States',
    founder_advantage: 'Ran a family dental clinic for six years and knows 40 clinic owners.',
    links: [],
    notes: '',
    ...overrides,
  };
}

export function evidenceDocsForDb(): {
  code: string;
  source: string;
  source_label: string;
  url: string;
  canonical_url: string;
  title: string;
  author: string | null;
  published_at: string | null;
  snippet: string | null;
  content: string;
  content_hash: string;
  kind: string;
  retrieved_at: string;
}[] {
  return [
    {
      code: 'EV-01',
      source: 'hn',
      source_label: 'Hacker News',
      url: EVIDENCE_ROWS[0]!.url,
      canonical_url: 'https://news.ycombinator.com/item?id=1',
      title: EVIDENCE_ROWS[0]!.title,
      author: EVIDENCE_ROWS[0]!.author ?? null,
      published_at: EVIDENCE_ROWS[0]!.published_at ?? null,
      snippet: EVIDENCE_ROWS[0]!.snippet,
      content: DOC_TEXT,
      content_hash: EVIDENCE_ROWS[0]!.content_hash,
      kind: 'pain',
      retrieved_at: EVIDENCE_ROWS[0]!.retrieved_at,
    },
    {
      code: 'EV-02',
      source: 'web',
      source_label: 'Web',
      url: EVIDENCE_ROWS[1]!.url,
      canonical_url: 'https://example.com/pricing',
      title: EVIDENCE_ROWS[1]!.title,
      author: null,
      published_at: null,
      snippet: EVIDENCE_ROWS[1]!.snippet,
      content: 'Most small clinic bookkeeping platforms charge a monthly subscription of 299 dollars per location.',
      content_hash: EVIDENCE_ROWS[1]!.content_hash,
      kind: 'pricing',
      retrieved_at: EVIDENCE_ROWS[1]!.retrieved_at,
    },
  ];
}

export interface InsertCaseOptions {
  userId: string;
  input?: Partial<CaseInput>;
  archived?: boolean;
  status?: string;
}

export async function insertCase(opts: InsertCaseOptions): Promise<string> {
  const c = sampleCaseInput(opts.input);
  const row = await queryOne<{ id: string }>(
    `insert into cases
       (user_id, title, one_liner, description, customer, business_model, price_point, stage, geography,
        founder_advantage, links, notes, status, archived_at)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13, case when $14 then now() else null end)
     returning id`,
    [
      opts.userId,
      c.title,
      c.one_liner,
      c.description,
      c.customer,
      c.business_model,
      c.price_point,
      c.stage,
      c.geography,
      c.founder_advantage,
      JSON.stringify(c.links),
      c.notes,
      opts.status ?? 'draft',
      Boolean(opts.archived),
    ],
  );
  return row!.id;
}

export interface InsertRunOptions {
  userId: string;
  caseId: string;
  status?: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  plan?: PlanId;
  steps?: { key: string; label: string; short?: string }[];
  stepIndex?: number;
  createdAt?: string;
  leaseUntil?: string | null;
  attempts?: number;
  progress?: number;
  error?: string | null;
  title?: string;
  /** Insert a sealed report (defaults to the shared fixture report). */
  report?: ReportPayload | null;
  /** Insert fixture evidence documents for the run. */
  evidence?: boolean;
  shareEnabled?: boolean;
  shareToken?: string | null;
}

export interface InsertedRun {
  runId: string;
  report: ReportPayload | null;
}

export async function insertRun(opts: InsertRunOptions): Promise<InsertedRun> {
  const status = opts.status ?? 'queued';
  const steps = opts.steps ?? buildSteps(opts.plan ?? 'free');
  const stepIndex = opts.stepIndex ?? (status === 'completed' ? steps.length : 0);
  const c = sampleCaseInput({ title: opts.title ?? 'LedgerLens' });
  const row = await queryOne<{ id: string }>(
    `insert into audit_runs
       (case_id, user_id, version, title, plan, engine, engine_label, status, steps, step_index, progress,
        current_step, case_snapshot, budget, usage, state, attempts, error, lease_until, started_at,
        completed_at, share_enabled, share_token, created_at)
     values ($1,$2,1,$3,$4,'rules','Rules engine · deterministic, keyless',$5,$6::jsonb,$7,$8,$9,$10::jsonb,'{}'::jsonb,'{}'::jsonb,'{}'::jsonb,$11,$12,$13,
        case when $5 = 'queued' then null else now() end,
        case when $5 in ('completed','failed','cancelled') then now() else null end,
        $14,$15, coalesce($16::timestamptz, now()))
     returning id`,
    [
      opts.caseId,
      opts.userId,
      opts.title ?? 'LedgerLens',
      opts.plan ?? 'free',
      status,
      JSON.stringify(steps),
      stepIndex,
      opts.progress ?? (status === 'completed' ? 100 : 0),
      status === 'completed' ? null : (steps[stepIndex]?.key ?? null),
      JSON.stringify(c),
      opts.attempts ?? 0,
      opts.error ?? null,
      opts.leaseUntil ?? null,
      opts.shareEnabled ?? false,
      opts.shareToken ?? null,
      opts.createdAt ?? null,
    ],
  );
  const runId = row!.id;

  let report: ReportPayload | null = null;
  if (opts.report !== null && status === 'completed') {
    report = opts.report ?? makeReport();
    await execute(
      `insert into audit_reports
         (run_id, case_id, user_id, verdict, score, raw_score, confidence, summary, engine, engine_label, report,
          grounding_rate, verified_citations, unverified_citations, total_citations, evidence_count)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16)`,
      [
        runId,
        opts.caseId,
        opts.userId,
        report.verdict,
        report.score,
        report.raw_score,
        report.confidence,
        report.executive_summary,
        report.engine.id,
        report.engine.label,
        JSON.stringify(report),
        report.citation_audit.grounding_rate,
        report.citation_audit.verified,
        report.citation_audit.unverified,
        report.citation_audit.total_citations,
        2,
      ],
    );
  }

  if (opts.evidence !== false) {
    for (const d of evidenceDocsForDb()) {
      await execute(
        `insert into evidence_documents
           (run_id, user_id, code, source, source_label, url, canonical_url, title, author, published_at, snippet,
            content, content_hash, kind, retrieved_at)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
        [
          runId,
          opts.userId,
          d.code,
          d.source,
          d.source_label,
          d.url,
          d.canonical_url,
          d.title,
          d.author,
          d.published_at,
          d.snippet,
          d.content,
          d.content_hash,
          d.kind,
          d.retrieved_at,
        ],
      );
    }
  }

  await execute(
    `update cases set latest_run_id = $2,
       status = case when $3 = 'completed' then 'ready' when $3 = 'failed' then 'failed' else status end,
       updated_at = now()
     where id = $1`,
    [opts.caseId, runId, status],
  );

  return { runId, report };
}

/** Build a JSON Request for route-handler tests (same-origin by default). */
export function jsonRequest(
  path: string,
  method: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Request {
  const init: RequestInit = {
    method,
    headers: {
      origin: APP_ORIGIN,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
  };
  if (body !== undefined) init.body = JSON.stringify(body);
  return new Request(`${APP_ORIGIN}${path}`, init);
}

export function getRequest(path: string, headers: Record<string, string> = {}): Request {
  return new Request(`${APP_ORIGIN}${path}`, { method: 'GET', headers });
}

export function params<T extends Record<string, string>>(value: T): { params: Promise<T> } {
  return { params: Promise.resolve(value) };
}

export interface ErrorLike {
  error: { code: string; message: string; details?: Record<string, unknown> };
}

export async function readJson<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}
