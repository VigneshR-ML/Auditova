// Row mappers + shared read queries. Every function takes explicit columns so
// API responses stay predictable.

import { query, queryOne } from '@/lib/db';
import { demoCredentials } from '@/lib/env';
import type {
  CaseInput,
  CaseRecord,
  EvidenceRow,
  IdeaBrief,
  ReportPayload,
  ReportRecord,
  RunRecord,
  RunStatus,
} from '@/lib/types';

export function iso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function isoReq(value: unknown): string {
  return iso(value) ?? new Date(0).toISOString();
}

function num(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function obj<T>(value: unknown, fallback: T): T {
  if (value && typeof value === 'object') return value as T;
  return fallback;
}

export const CASE_COLUMNS = `id, user_id, title, one_liner, description, customer, business_model, price_point, stage, geography,
  founder_advantage, links, notes, validated_brief, status, latest_run_id, archived_at, created_at, updated_at`;

export function mapCaseRow(row: Record<string, any>): CaseRecord {
  return {
    id: row.id,
    user_id: row.user_id,
    title: row.title ?? '',
    one_liner: row.one_liner ?? '',
    description: row.description ?? '',
    customer: row.customer ?? '',
    business_model: row.business_model ?? '',
    price_point: row.price_point ?? '',
    stage: row.stage ?? '',
    geography: row.geography ?? '',
    founder_advantage: row.founder_advantage ?? '',
    links: Array.isArray(row.links) ? (row.links as string[]) : [],
    notes: row.notes ?? '',
    validated_brief:
      row.validated_brief && typeof row.validated_brief === 'object' ? (row.validated_brief as IdeaBrief) : null,
    status: row.status ?? 'draft',
    latest_run_id: row.latest_run_id ?? null,
    archived_at: iso(row.archived_at),
    created_at: isoReq(row.created_at),
    updated_at: isoReq(row.updated_at),
  };
}

export const RUN_COLUMNS = `id, case_id, user_id, version, title, plan, engine, engine_label, status, steps, step_index, progress,
  current_step, case_snapshot, budget, usage, attempts, error, lease_until, heartbeat_at, started_at, completed_at,
  share_enabled, share_token, created_at`;

export function mapRunRow(row: Record<string, any>): RunRecord {
  return {
    id: row.id,
    case_id: row.case_id,
    user_id: row.user_id,
    version: num(row.version, 1),
    title: row.title ?? '',
    plan: row.plan,
    engine: row.engine ?? 'rules',
    engine_label: row.engine_label ?? '',
    status: row.status as RunStatus,
    steps: Array.isArray(row.steps) ? row.steps : [],
    step_index: num(row.step_index, 0),
    progress: num(row.progress, 0),
    current_step: row.current_step ?? null,
    case_snapshot: obj<CaseInput>(row.case_snapshot, {} as CaseInput),
    budget: obj(row.budget, {} as RunRecord['budget']),
    usage: obj(row.usage, {} as RunRecord['usage']),
    attempts: num(row.attempts, 0),
    error: row.error ?? null,
    lease_until: iso(row.lease_until),
    heartbeat_at: iso(row.heartbeat_at),
    started_at: iso(row.started_at),
    completed_at: iso(row.completed_at),
    share_enabled: Boolean(row.share_enabled),
    share_token: row.share_token ?? null,
    created_at: isoReq(row.created_at),
  };
}

export function mapReportRow(row: Record<string, any>): ReportRecord {
  return {
    run_id: row.run_id,
    case_id: row.case_id,
    user_id: row.user_id,
    verdict: row.verdict,
    score: num(row.score),
    raw_score: num(row.raw_score),
    confidence: row.confidence,
    summary: row.summary ?? '',
    engine: row.engine ?? 'rules',
    engine_label: row.engine_label ?? '',
    report: row.report as ReportPayload,
    grounding_rate: num(row.grounding_rate),
    verified_citations: num(row.verified_citations),
    unverified_citations: num(row.unverified_citations),
    total_citations: num(row.total_citations),
    evidence_count: num(row.evidence_count),
    created_at: isoReq(row.created_at),
  };
}

export function mapEvidenceRow(row: Record<string, any>): EvidenceRow {
  return {
    id: row.id,
    code: row.code,
    source: row.source,
    source_label: row.source_label,
    url: row.url,
    title: row.title,
    author: row.author ?? null,
    published_at: iso(row.published_at),
    snippet: row.snippet ?? null,
    content_hash: row.content_hash,
    kind: row.kind ?? 'other',
    query: row.query ?? null,
    relevance: num(row.relevance, 0.5),
    metadata: obj(row.metadata, {}),
    retrieved_at: isoReq(row.retrieved_at),
  };
}

export async function getCaseForUser(id: string, userId: string, includeArchived = false): Promise<CaseRecord | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const row = await queryOne(
    `select ${CASE_COLUMNS} from cases where id = $1 and user_id = $2 ${includeArchived ? '' : 'and archived_at is null'}`,
    [id, userId],
  );
  return row ? mapCaseRow(row) : null;
}

export async function getRunById(id: string): Promise<RunRecord | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const row = await queryOne(`select ${RUN_COLUMNS} from audit_runs where id = $1`, [id]);
  return row ? mapRunRow(row) : null;
}

export async function getRunForUser(id: string, userId: string): Promise<RunRecord | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const row = await queryOne(`select ${RUN_COLUMNS} from audit_runs where id = $1 and user_id = $2`, [id, userId]);
  return row ? mapRunRow(row) : null;
}

export async function getReportByRunId(runId: string): Promise<ReportRecord | null> {
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return null;
  const row = await queryOne(`select * from audit_reports where run_id = $1`, [runId]);
  return row ? mapReportRow(row) : null;
}

export async function listEvidenceByRun(runId: string): Promise<EvidenceRow[]> {
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return [];
  const rows = await query(
    `select id, code, source, source_label, url, title, author, published_at, snippet, content_hash, kind, query,
            relevance, metadata, retrieved_at
       from evidence_documents where run_id = $1 order by code asc`,
    [runId],
  );
  return rows.map(mapEvidenceRow);
}

export interface CaseWithReport {
  case: CaseRecord;
  latest_run: (RunRecord & { report_summary?: { verdict: string; score: number } | null }) | null;
}

export async function listCasesForUser(userId: string, includeArchived = false): Promise<CaseWithReport[]> {
  const rows = await query(
    `select ${CASE_COLUMNS.split(', ')
      .map((c) => `c.${c.trim()}`)
      .join(', ')},
      r.status as run_status, r.progress as run_progress, r.engine_label as run_engine_label,
      r.current_step as run_current_step, r.plan as run_plan, r.version as run_version, r.engine as run_engine,
      r.steps as run_steps, r.step_index as run_step_index, r.case_snapshot as run_case_snapshot,
      r.budget as run_budget, r.usage as run_usage, r.error as run_error, r.lease_until as run_lease_until,
      r.heartbeat_at as run_heartbeat_at, r.started_at as run_started_at, r.completed_at as run_completed_at,
      r.share_enabled as run_share_enabled, r.share_token as run_share_token, r.created_at as run_created_at,
      r.title as run_title, r.case_id as run_case_id, r.user_id as run_user_id, r.id as run_id,
      rep.verdict as verdict, rep.score as score
     from cases c
     left join audit_runs r on r.id = c.latest_run_id
     left join audit_reports rep on rep.run_id = c.latest_run_id
     where c.user_id = $1 ${includeArchived ? '' : 'and c.archived_at is null'}
     order by c.updated_at desc
     limit 200`,
    [userId],
  );
  return rows.map((row) => {
    const rec = row as Record<string, any>;
    const latest = rec.run_id
      ? {
          ...mapRunRow({
            ...rec,
            id: rec.run_id,
            case_id: rec.run_case_id,
            user_id: rec.run_user_id,
            version: rec.run_version,
            title: rec.run_title,
            plan: rec.run_plan,
            status: rec.run_status,
            progress: rec.run_progress,
            engine_label: rec.run_engine_label,
            current_step: rec.run_current_step,
            steps: rec.run_steps,
            step_index: rec.run_step_index,
            case_snapshot: rec.run_case_snapshot,
            budget: rec.run_budget,
            usage: rec.run_usage,
            error: rec.run_error,
            lease_until: rec.run_lease_until,
            heartbeat_at: rec.run_heartbeat_at,
            started_at: rec.run_started_at,
            completed_at: rec.run_completed_at,
            share_enabled: rec.run_share_enabled,
            share_token: rec.run_share_token,
            created_at: rec.run_created_at,
            engine: rec.run_engine,
            attempts: 0,
          }),
          report_summary: rec.verdict ? { verdict: rec.verdict, score: num(rec.score) } : null,
        }
      : null;
    return { case: mapCaseRow(rec), latest_run: latest };
  });
}

export interface SharedRun {
  run: RunRecord;
  report: ReportRecord;
  evidence: EvidenceRow[];
}

export async function getSharedRunByToken(token: string): Promise<SharedRun | null> {
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(token)) return null;
  const row = await queryOne(`select ${RUN_COLUMNS} from audit_runs where share_token = $1 and share_enabled = true and status = 'completed'`, [token]);
  if (!row) return null;
  const run = mapRunRow(row);
  const report = await getReportByRunId(run.id);
  if (!report) return null;
  const evidence = await listEvidenceByRun(run.id);
  return { run, report, evidence };
}

/** Public sample docket: newest completed report owned by the seeded demo account. */
export async function getSampleDocket(): Promise<SharedRun | null> {
  const creds = demoCredentials();
  if (!creds) return null;
  const row = await queryOne(
    `select ${RUN_COLUMNS.split(', ')
      .map((c) => `r.${c.trim()}`)
      .join(', ')}
       from audit_runs r
       join users u on u.id = r.user_id
       join audit_reports rep on rep.run_id = r.id
      where lower(u.email) = $1 and r.status = 'completed'
      order by r.completed_at desc nulls last
      limit 1`,
    [creds.email],
  );
  if (!row) return null;
  const run = mapRunRow(row);
  const report = await getReportByRunId(run.id);
  if (!report) return null;
  const evidence = await listEvidenceByRun(run.id);
  return { run, report, evidence };
}
