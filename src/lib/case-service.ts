// Case mutations + API-shaped read helpers. Route handlers stay thin.

import { query, queryOne, withTransaction } from '@/lib/db';
import { CASE_COLUMNS, RUN_COLUMNS, mapCaseRow, mapRunRow } from '@/lib/repo';
import { getQuotaSnapshot, lockQuota } from '@/lib/usage';
import { cancelRun, RunError } from '@/lib/pipeline/runner';
import type { CaseInput, CaseRecord, CaseStatus, PlanId, RunRecord, RunStatus, Verdict } from '@/lib/types';

const UUID_RE = /^[0-9a-f-]{36}$/i;

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export interface CaseSummary {
  id: string;
  title: string;
  one_liner: string;
  customer: string;
  status: CaseStatus;
  latest_run_id: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  latest_run: {
    id: string;
    version: number;
    status: RunStatus;
    progress: number;
    plan: PlanId;
    engine_label: string;
    created_at: string;
    completed_at: string | null;
    error: string | null;
    verdict: Verdict | null;
    score: number | null;
  } | null;
}

export function summarizeCase(c: CaseRecord, run: RunRecord | null, summary?: { verdict: string; score: number } | null): CaseSummary {
  return {
    id: c.id,
    title: c.title,
    one_liner: c.one_liner,
    customer: c.customer,
    status: c.status,
    latest_run_id: c.latest_run_id,
    archived_at: c.archived_at ?? null,
    created_at: c.created_at,
    updated_at: c.updated_at,
    latest_run: run
      ? {
          id: run.id,
          version: run.version,
          status: run.status,
          progress: run.progress,
          plan: run.plan,
          engine_label: run.engine_label,
          created_at: run.created_at,
          completed_at: run.completed_at,
          error: run.error,
          verdict: (summary?.verdict ?? null) as Verdict | null,
          score: summary?.score ?? null,
        }
      : null,
  };
}

function caseLimitError(plan: PlanId, planName: string, active: number, max: number): RunError {
  return new RunError(
    'CASE_LIMIT',
    `Your ${planName} plan allows ${max} active case${max === 1 ? '' : 's'} (you have ${active}). Archive a case or upgrade your plan to open another.`,
    { plan, active_cases: active, max_active_cases: max },
  );
}

/** Per-plan filing limits (links per filing, private-notes length). */
function assertFilingWithinPlan(
  plan: PlanId,
  planName: string,
  limits: { maxLinks: number; notesLimit: number },
  input: { links?: string[]; notes?: string },
): void {
  if (input.links && input.links.length > limits.maxLinks) {
    throw new RunError(
      'CASE_LIMIT',
      `Your ${planName} plan allows up to ${limits.maxLinks} link${limits.maxLinks === 1 ? '' : 's'} per filing (${input.links.length} supplied). Remove some links or upgrade your plan.`,
      { plan, feature: 'links', max_links: limits.maxLinks },
    );
  }
  if (typeof input.notes === 'string' && input.notes.length > limits.notesLimit) {
    throw new RunError(
      'CASE_LIMIT',
      `Your ${planName} plan allows up to ${limits.notesLimit.toLocaleString('en-US')} characters of private notes (${input.notes.length.toLocaleString('en-US')} supplied). Shorten them or upgrade your plan.`,
      { plan, feature: 'notes', notes_limit: limits.notesLimit },
    );
  }
}

export async function createCase(userId: string, input: CaseInput): Promise<CaseRecord> {
  return withTransaction(async (client) => {
    const snapshot = await lockQuota(client, userId);
    assertFilingWithinPlan(snapshot.plan, snapshot.limits.name, snapshot.limits, input);
    if (!snapshot.canCreateCase) {
      throw caseLimitError(snapshot.plan, snapshot.limits.name, snapshot.activeCases, snapshot.maxActiveCases);
    }
    const res = await client.query(
      `insert into cases
         (user_id, title, one_liner, description, customer, business_model, price_point, stage, geography,
          founder_advantage, links, notes, validated_brief)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13::jsonb)
       returning ${CASE_COLUMNS}`,
      [
        userId,
        input.title,
        input.one_liner,
        input.description,
        input.customer,
        input.business_model,
        input.price_point,
        input.stage,
        input.geography,
        input.founder_advantage,
        JSON.stringify(input.links ?? []),
        input.notes,
        JSON.stringify(input.validated_brief ?? null),
      ],
    );
    const c = mapCaseRow(res.rows[0]);
    await client.query(`insert into product_events (user_id, name, props) values ($1, 'case_created', $2::jsonb)`, [
      userId,
      JSON.stringify({ case_id: c.id }),
    ]);
    return c;
  });
}

const PATCHABLE: { key: keyof CaseInput; column: string; json?: boolean }[] = [
  { key: 'title', column: 'title' },
  { key: 'one_liner', column: 'one_liner' },
  { key: 'description', column: 'description' },
  { key: 'customer', column: 'customer' },
  { key: 'business_model', column: 'business_model' },
  { key: 'price_point', column: 'price_point' },
  { key: 'stage', column: 'stage' },
  { key: 'geography', column: 'geography' },
  { key: 'founder_advantage', column: 'founder_advantage' },
  { key: 'links', column: 'links', json: true },
  { key: 'notes', column: 'notes' },
  { key: 'validated_brief', column: 'validated_brief', json: true },
];

export async function updateCase(userId: string, caseId: string, patch: Partial<CaseInput>): Promise<CaseRecord | null> {
  if (!isUuid(caseId)) return null;
  const snapshot = await getQuotaSnapshot(userId);
  assertFilingWithinPlan(snapshot.plan, snapshot.limits.name, snapshot.limits, patch);
  const sets: string[] = [];
  const params: unknown[] = [caseId, userId];
  for (const field of PATCHABLE) {
    const value = patch[field.key];
    if (value === undefined) continue;
    params.push(field.json ? JSON.stringify(value) : value);
    sets.push(`${field.column} = $${params.length}${field.json ? '::jsonb' : ''}`);
  }
  if (sets.length === 0) return null;
  const row = await queryOne(
    `update cases set ${sets.join(', ')}, updated_at = now()
      where id = $1 and user_id = $2 and archived_at is null
      returning ${CASE_COLUMNS}`,
    params,
  );
  return row ? mapCaseRow(row) : null;
}

export async function setCaseArchived(userId: string, caseId: string, archived: boolean): Promise<CaseRecord | null> {
  if (!isUuid(caseId)) return null;
  if (archived) {
    // Cancel any in-flight hearing first so an archived case never hides a running job.
    const active = await query<{ id: string }>(
      `select id from audit_runs where case_id = $1 and user_id = $2 and status in ('queued', 'running')`,
      [caseId, userId],
    );
    for (const r of active) await cancelRun(r.id, userId, 'case_archived');
    const row = await queryOne(
      `update cases set archived_at = coalesce(archived_at, now()), updated_at = now()
        where id = $1 and user_id = $2 returning ${CASE_COLUMNS}`,
      [caseId, userId],
    );
    return row ? mapCaseRow(row) : null;
  }
  return withTransaction(async (client) => {
    const snapshot = await lockQuota(client, userId);
    const existing = await client.query(`select ${CASE_COLUMNS} from cases where id = $1 and user_id = $2 for update`, [caseId, userId]);
    const found = existing.rows[0];
    if (!found) return null;
    if (found.archived_at && !snapshot.canCreateCase) {
      throw caseLimitError(snapshot.plan, snapshot.limits.name, snapshot.activeCases, snapshot.maxActiveCases);
    }
    const updated = await client.query(`update cases set archived_at = null, updated_at = now() where id = $1 returning ${CASE_COLUMNS}`, [caseId]);
    return mapCaseRow(updated.rows[0]);
  });
}

export interface RunSummaryRow extends RunRecord {
  verdict: Verdict | null;
  score: number | null;
}

export async function listRunsForCase(caseId: string, userId: string): Promise<RunSummaryRow[]> {
  if (!isUuid(caseId)) return [];
  const cols = RUN_COLUMNS.split(',')
    .map((c) => `r.${c.trim()}`)
    .join(', ');
  const rows = await query(
    `select ${cols}, rep.verdict as rep_verdict, rep.score as rep_score
       from audit_runs r
       left join audit_reports rep on rep.run_id = r.id
      where r.case_id = $1 and r.user_id = $2
      order by r.version desc
      limit 50`,
    [caseId, userId],
  );
  return rows.map((r) => {
    const rec = r as Record<string, any>;
    return {
      ...mapRunRow(rec),
      verdict: (rec.rep_verdict ?? null) as Verdict | null,
      score: rec.rep_score === null || rec.rep_score === undefined ? null : Number(rec.rep_score),
    };
  });
}
