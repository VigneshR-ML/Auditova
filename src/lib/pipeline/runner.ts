// Resumable, lease-protected hearing runner. Every pipeline step reads and
// writes `audit_runs.state`; a crash between steps loses nothing and a cron
// sweep (or the next client tick) picks the run back up.

import { query, queryOne, execute, withTransaction } from '@/lib/db';
import { intEnv } from '@/lib/env';
import { getPlan } from '@/lib/plans';
import { buildSteps, isRebuttalStep, LEASE_SECONDS, MAX_STEP_ATTEMPTS } from './steps';
import { chargeAudit, lockQuota, refundAuditQuota } from '@/lib/usage';
import { RUN_COLUMNS, mapRunRow, iso } from '@/lib/repo';
import { buildQueryPlan, mergeSourceStatuses, type QueryPlan } from '@/lib/research/orchestrator';
import type { ResearchDoc } from '@/lib/research/adapters';
import {
  createDefaultRetrievalDeps,
  initRetrieval,
  retrievalStatuses,
  runBuildersStage,
  runDiscoveryStage,
  runEvaluationStage,
  type RetrievalState,
} from '@/lib/research/pipeline';
import { MIN_CONFIDENCE } from '@/lib/research/gate';
import {
  buildIntakeRules,
  classifyDoc,
  emptyDebate,
  executiveSummaryRules,
  judgeRules,
  mineExhibitsRules,
  openingStatementsRules,
  rebuttalRoundRules,
  scoreDimensionsRules,
  type RuleDoc,
} from '@/lib/courtroom/rules';
import {
  llmIntake,
  llmJudge,
  llmMineExhibits,
  llmOpening,
  llmRebuttal,
  llmScoreDimensions,
  type LlmRunCtx,
} from '@/lib/courtroom/llm';
import { detectLlm, engineDescription } from '@/lib/ai/provider';
import {
  RUBRIC_NAME,
  WEIGHTS_VERSION,
  applyEvidenceCaps,
  computeConfidence,
  downgradeConfidence,
  verdictForScore,
  weightedScore,
} from '@/lib/courtroom/scoring';
import {
  buildCitationAudit,
  collectClaimRecords,
  guardDebate,
  guardDimensions,
  guardExhibits,
  guardRuling,
  indexDocs,
  type DocIndex,
} from '@/lib/courtroom/verify';
import { canonicalUrl } from '@/lib/utils/url';
import { sha256Hex } from '@/lib/utils/crypto';
import type {
  CaseInput,
  CitationAudit,
  DebateTranscript,
  DimensionScore,
  Exhibit,
  Intake,
  JudgeRuling,
  PlanId,
  ReportPayload,
  RunBudget,
  RunRecord,
  RunUsage,
  ScoringResult,
  SourceStatus,
} from '@/lib/types';

export class RunError extends Error {
  constructor(
    public readonly code: 'NOT_FOUND' | 'CASE_BUSY' | 'QUOTA_EXCEEDED' | 'CASE_LIMIT' | 'INVALID',
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'RunError';
  }
}

export interface RunState {
  intake?: Intake;
  /** Legacy query plan kept for compatibility; retrieval uses `retrieval`. */
  queries?: QueryPlan;
  retrieval?: RetrievalState;
  source_status?: SourceStatus[];
  exhibits?: Exhibit[];
  dimensions?: DimensionScore[];
  scoring?: ScoringResult;
  debate?: DebateTranscript;
  ruling?: JudgeRuling;
  audit?: CitationAudit;
  report?: ReportPayload;
  judge_verdict_overridden?: boolean;
}

interface EngineOverride {
  id: string;
  label: string;
}

// ── Small helpers ────────────────────────────────────────────────────────────

export async function recordEvent(name: string, userId: string | null, props: Record<string, unknown> = {}): Promise<void> {
  try {
    await execute(`insert into product_events (user_id, name, props) values ($1, $2, $3::jsonb)`, [userId, name, JSON.stringify(props)]);
  } catch (err) {
    console.warn('[events] failed to record', name, err instanceof Error ? err.message : err);
  }
}

function initialUsage(): RunUsage {
  return { llm_calls: 0, input_tokens: 0, output_tokens: 0, queries: 0, evidence_docs: 0 };
}

export function budgetForPlan(plan: PlanId): RunBudget {
  const limits = getPlan(plan);
  return {
    queries: limits.queries,
    maxEvidence: limits.maxEvidence,
    debateRounds: limits.debateRounds,
    maxLlmCalls: limits.maxLlmCalls,
    maxInputCharsPerCall: intEnv('LLM_MAX_INPUT_CHARS', 24_000, 4_000, 120_000),
  };
}

function emptyRuling(): JudgeRuling {
  return {
    verdict: 'PIVOT',
    headline: '',
    reasoning: '',
    reasons: [],
    kill_assumption: { assumption: '', why: '', test: '' },
    change_conditions: [],
    action_plan: [],
    pivots: [],
    confidence: 'low',
  };
}

interface RawDocRow extends Record<string, unknown> {
  id: string;
  code: string;
  source: string;
  source_label: string;
  url: string;
  title: string;
  author: string | null;
  published_at: unknown;
  snippet: string | null;
  content: string;
  kind: string;
  query: string | null;
  relevance: unknown;
  metadata: unknown;
}

function mapRuleDoc(row: RawDocRow): RuleDoc {
  return {
    id: row.id,
    code: row.code,
    source: row.source,
    source_label: row.source_label,
    url: row.url,
    title: row.title,
    author: row.author,
    published_at: iso(row.published_at),
    snippet: row.snippet,
    content: row.content,
    kind: row.kind,
    query: row.query,
    relevance: Number(row.relevance),
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
  };
}

const DOC_COLUMNS = `id, code, source, source_label, url, title, author, published_at, snippet, content, kind, query, relevance, metadata`;

export async function loadDocs(runId: string): Promise<RuleDoc[]> {
  const rows = await query<RawDocRow>(`select ${DOC_COLUMNS} from evidence_documents where run_id = $1 order by code asc`, [runId]);
  return rows.map(mapRuleDoc);
}

/** Insert research docs for a run, deduped by canonical URL. Updates usage.evidence_docs. */
async function saveResearchDocs(runId: string, userId: string, docs: ResearchDoc[], usage: RunUsage): Promise<number> {
  if (docs.length === 0) return 0;
  const maxRow = await queryOne<{ n: number }>(
    `select coalesce(max(substring(code from 2)::int), 0) as n from evidence_documents where run_id = $1 and code ~ '^E[0-9]+$'`,
    [runId],
  );
  let seq = Number(maxRow?.n ?? 0);
  let inserted = 0;
  const seen = new Set<string>();
  for (const doc of docs) {
    const rawUrl = String(doc.url || '').trim();
    if (!/^https?:\/\//i.test(rawUrl)) continue;
    const canon = canonicalUrl(rawUrl);
    if (seen.has(canon)) continue;
    seen.add(canon);
    const content = (doc.content || '').trim();
    if (content.length < 20) continue;
    const code = `E${String(seq + 1).padStart(2, '0')}`;
    const relevance =
      typeof doc.relevance === 'number' && Number.isFinite(doc.relevance)
        ? Math.max(0, Math.min(1, doc.relevance))
        : 0.5;
    const row = await queryOne<{ id: string }>(
      `insert into evidence_documents
         (run_id, user_id, code, source, source_label, url, canonical_url, title, author, published_at, snippet, content,
          content_hash, kind, query, relevance, metadata)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17::jsonb)
       on conflict (run_id, canonical_url) do nothing
       returning id`,
      [
        runId,
        userId,
        code,
        doc.source,
        doc.source_label,
        rawUrl,
        canon,
        (doc.title || rawUrl).slice(0, 300),
        doc.author ?? null,
        doc.published_at ?? null,
        (doc.snippet ?? content.slice(0, 400)).slice(0, 600),
        content,
        sha256Hex(content),
        doc.kind ?? 'other',
        doc.query ?? null,
        relevance,
        JSON.stringify(doc.metadata ?? {}),
      ],
    );
    if (row) {
      seq += 1;
      inserted += 1;
    }
  }
  usage.evidence_docs = (usage.evidence_docs ?? 0) + inserted;
  return inserted;
}

/**
 * Classify, gate and trim evidence to the plan's dossier cap, then renumber
 * E01..En. Relevance is the retrieval gate confidence (0..1): only documents
 * that survived the ≥ 0.70 gate are kept, ranked by confidence.
 */
async function pruneAndRecode(runId: string, _c: CaseInput, maxEvidence: number): Promise<RuleDoc[]> {
  return withTransaction(async (client) => {
    const res = await client.query(`select ${DOC_COLUMNS} from evidence_documents where run_id = $1 order by code asc for update`, [runId]);
    const docs = (res.rows as RawDocRow[]).map(mapRuleDoc);
    const enriched = docs.map((d) => {
      const kind = classifyDoc(d);
      const relevance = typeof d.relevance === 'number' && Number.isFinite(d.relevance) ? d.relevance : 0;
      return { ...d, kind, relevance };
    });
    const passed = enriched.filter((d) => d.relevance >= MIN_CONFIDENCE);
    passed.sort((a, b) => b.relevance - a.relevance || a.code.localeCompare(b.code));
    const kept = passed.slice(0, Math.max(1, maxEvidence));
    const keepIds = new Set(kept.map((d) => d.id));
    const dropIds = enriched.filter((d) => !keepIds.has(d.id)).map((d) => d.id);
    if (dropIds.length > 0) {
      await client.query(`delete from evidence_documents where run_id = $1 and id = any($2::uuid[])`, [runId, dropIds]);
    }
    await client.query(`update evidence_documents set code = 'TMP-' || id::text where run_id = $1`, [runId]);
    const out: RuleDoc[] = [];
    for (let i = 0; i < kept.length; i++) {
      const d = kept[i]!;
      const code = `E${String(i + 1).padStart(2, '0')}`;
      await client.query(`update evidence_documents set code = $2, kind = $3, relevance = $4 where id = $1`, [d.id, code, d.kind, d.relevance]);
      out.push({ ...d, code });
    }
    return out;
  });
}

// ── Run creation ─────────────────────────────────────────────────────────────

export async function createAuditRun(userId: string, caseId: string): Promise<RunRecord> {
  if (!/^[0-9a-f-]{36}$/i.test(caseId)) throw new RunError('NOT_FOUND', 'Case not found');
  return withTransaction(async (client) => {
    await client.query(`select pg_advisory_xact_lock(hashtext($1))`, [`case:${caseId}`]);
    const caseRes = await client.query(
      `select id, title, one_liner, description, customer, business_model, price_point, stage, geography,
              founder_advantage, links, notes, validated_brief, status, latest_run_id
         from cases where id = $1 and user_id = $2 and archived_at is null for update`,
      [caseId, userId],
    );
    const cRow = caseRes.rows[0];
    if (!cRow) throw new RunError('NOT_FOUND', 'Case not found');
    if (cRow.latest_run_id) {
      const active = await client.query(`select id, status from audit_runs where id = $1 and status in ('queued','running')`, [cRow.latest_run_id]);
      if (active.rows[0]) {
        throw new RunError('CASE_BUSY', 'A hearing is already in progress for this case.', { run_id: active.rows[0].id as string });
      }
    }

    const snapshot = await lockQuota(client, userId);
    if (!snapshot.canRunAudit) {
      const globalCap = snapshot.plan === 'free' && snapshot.globalFreeRemaining === 0;
      throw new RunError(
        'QUOTA_EXCEEDED',
        globalCap
          ? 'The free pilot capacity is full for this month. Join the waitlist or upgrade for a full hearing.'
          : 'You have used all audits included in your plan this period.',
        {
        plan: snapshot.plan,
        used: snapshot.auditsUsed,
        limit: snapshot.auditsLimit,
        period_end: snapshot.periodEnd,
          global_free_used: snapshot.globalFreeUsed,
          global_free_limit: snapshot.globalFreeLimit,
          credit_balance: snapshot.creditBalance,
        },
      );
    }

    const snapshotCase: CaseInput = {
      title: cRow.title,
      one_liner: cRow.one_liner,
      description: cRow.description,
      customer: cRow.customer ?? '',
      business_model: cRow.business_model ?? '',
      price_point: cRow.price_point ?? '',
      stage: cRow.stage ?? '',
      geography: cRow.geography ?? '',
      founder_advantage: cRow.founder_advantage ?? '',
      links: Array.isArray(cRow.links) ? cRow.links : [],
      notes: cRow.notes ?? '',
      validated_brief:
        cRow.validated_brief && typeof cRow.validated_brief === 'object' ? cRow.validated_brief : null,
    };

    const versionRes = await client.query(`select coalesce(max(version), 0) + 1 as v from audit_runs where case_id = $1`, [caseId]);
    const version = Number(versionRes.rows[0]?.v ?? 1);
    const plan = snapshot.plan;
    const steps = buildSteps(plan);
    const budget = budgetForPlan(plan);
    const engine = engineDescription();

    const runRes = await client.query(
      `insert into audit_runs
         (case_id, user_id, version, title, plan, engine, engine_label, status, steps, step_index, progress, current_step,
          case_snapshot, budget, usage, state)
       values ($1,$2,$3,$4,$5,$6,$7,'queued',$8::jsonb,0,0,$9,$10::jsonb,$11::jsonb,$12::jsonb,'{}'::jsonb)
       returning ${RUN_COLUMNS}`,
      [
        caseId,
        userId,
        version,
        snapshotCase.title,
        plan,
        engine.id,
        engine.label,
        JSON.stringify(steps),
        steps[0]?.key ?? 'intake',
        JSON.stringify(snapshotCase),
        JSON.stringify(budget),
        JSON.stringify(initialUsage()),
      ],
    );
    const run = mapRunRow(runRes.rows[0]);

    await chargeAudit(client, userId, run.id, plan, snapshot.auditsUsed >= snapshot.auditsLimit && snapshot.creditBalance > 0);
    await client.query(`update cases set latest_run_id = $2, status = 'running', updated_at = now() where id = $1`, [caseId, run.id]);
    await client.query(
      `insert into product_events (user_id, name, props) values ($1, 'audit_created', $2::jsonb)`,
      [userId, JSON.stringify({ run_id: run.id, case_id: caseId, plan, engine: engine.id, version })],
    );
    return run;
  });
}

// ── Step execution ───────────────────────────────────────────────────────────

interface StepEnv {
  run: RunRecord;
  state: RunState;
  usage: RunUsage;
  engineOverride?: EngineOverride;
}

async function runStep(key: string, env: StepEnv): Promise<{ done: boolean }> {
  const { run, state, usage } = env;
  const c = run.case_snapshot;
  const llmCfg = run.engine !== 'rules' ? detectLlm() : null;
  const llmCtx: LlmRunCtx | null = llmCfg ? { cfg: llmCfg, budget: run.budget, usage } : null;

  switch (key) {
    case 'intake': {
      const intake = (llmCtx ? await llmIntake(llmCtx, c) : null) ?? buildIntakeRules(c);
      state.intake = intake;
      state.queries = buildQueryPlan(c, run.budget.queries);
      state.source_status = state.source_status ?? [];
      state.debate = state.debate ?? emptyDebate();
      return { done: false };
    }

    case 'research_communities':
    case 'research_web':
    case 'research_builders': {
      const deps = createDefaultRetrievalDeps({
        saveDocs: (docs: ResearchDoc[]) => saveResearchDocs(run.id, run.user_id, docs, usage),
        usage,
        maxLlmCalls: run.budget.maxLlmCalls,
        plan: run.plan,
        llm: llmCfg,
      });
      const ctx = { deps, usage, budget: run.budget };
      const current = state.retrieval ?? initRetrieval(c, run.plan);
      state.retrieval =
        key === 'research_communities'
          ? await runDiscoveryStage(current, c, run.plan, ctx)
          : key === 'research_web'
            ? await runEvaluationStage(current, ctx)
            : await runBuildersStage(current, c, run.plan, ctx);
      state.source_status = mergeSourceStatuses(state.source_status ?? [], retrievalStatuses(state.retrieval));
      return { done: false };
    }

    case 'mine_evidence': {
      const docs = await pruneAndRecode(run.id, c, run.budget.maxEvidence);
      usage.evidence_docs = docs.length;
      const idx = indexDocs(docs);
      let exhibits: Exhibit[] | null = null;
      if (llmCtx && docs.length > 0) {
        const llmExhibits = await llmMineExhibits(llmCtx, c, docs, 16);
        if (llmExhibits) {
          const guarded = guardExhibits(llmExhibits, idx).filter((e) => e.grounded);
          if (guarded.length >= 2) exhibits = guarded.map((e, i) => ({ ...e, id: `EX-${String(i + 1).padStart(2, '0')}` }));
        }
      }
      if (!exhibits) {
        const rules = mineExhibitsRules({ caseInput: c, docs });
        exhibits = guardExhibits(rules, idx).filter((e) => e.grounded);
      }
      state.exhibits = exhibits;
      return { done: false };
    }

    case 'score_dimensions': {
      const docs = await loadDocs(run.id);
      const intake = state.intake ?? buildIntakeRules(c);
      const exhibits = state.exhibits ?? [];
      const rulesDims = scoreDimensionsRules({ caseInput: c, intake, docs, exhibits });
      const dims = (llmCtx ? await llmScoreDimensions(llmCtx, c, intake, docs, rulesDims) : null) ?? rulesDims;
      state.dimensions = dims;
      return { done: false };
    }

    case 'debate_opening': {
      const dims = state.dimensions ?? [];
      const exhibits = state.exhibits ?? [];
      let opening = null;
      if (llmCtx) opening = await llmOpening(llmCtx, c, dims, exhibits, await loadDocs(run.id));
      if (!opening) opening = openingStatementsRules({ caseInput: c, dimensions: dims, exhibits });
      state.debate = { opening, rounds: [] };
      return { done: false };
    }

    case 'citation_guard': {
      const docs = await loadDocs(run.id);
      const idx: DocIndex = indexDocs(docs);
      const exhibits = guardExhibits(state.exhibits ?? [], idx);
      const guardedDims = guardDimensions(state.dimensions ?? [], idx);
      const capped = applyEvidenceCaps(guardedDims);
      const rawScore = weightedScore(capped.map((d) => ({ weight: d.weight, score: d.raw_score })));
      const finalScore = weightedScore(capped);
      const verdict = verdictForScore(finalScore);
      const debate = guardDebate(state.debate ?? emptyDebate(), idx);
      const preAudit = buildCitationAudit(
        collectClaimRecords({ dimensions: capped, exhibits, debate, ruling: emptyRuling() }),
      );
      const confidence = computeConfidence({
        citationAccuracy: preAudit.citation_accuracy,
        groundClaims: preAudit.grounded_claims,
        dimensions: capped,
        evidenceCount: docs.length,
      });
      state.exhibits = exhibits;
      state.debate = debate;
      state.scoring = {
        dimensions: capped,
        raw_score: rawScore,
        final_score: finalScore,
        verdict,
        confidence,
        weights_version: WEIGHTS_VERSION,
        rubric: RUBRIC_NAME,
      };
      return { done: false };
    }

    case 'judge': {
      const scoring = state.scoring;
      if (!scoring) throw new Error('Judge reached before scoring');
      const docs = await loadDocs(run.id);
      const idx = indexDocs(docs);
      const dims = scoring.dimensions;
      const exhibits = state.exhibits ?? [];
      const debate = state.debate ?? emptyDebate();
      const intake = state.intake ?? buildIntakeRules(c);
      const preAudit = buildCitationAudit(collectClaimRecords({ dimensions: dims, exhibits, debate, ruling: emptyRuling() }));
      const capCount = dims.filter((d) => d.cap_applied).length;
      const meta = {
        rawScore: scoring.raw_score,
        finalScore: scoring.final_score,
        verdict: scoring.verdict,
        confidence: scoring.confidence,
        capCount,
        groundingRate: preAudit.grounding_rate,
      };
      const rulesRuling = judgeRules({ caseInput: c, intake, dimensions: dims, exhibits, scoring: meta });
      let ruling: JudgeRuling | null = null;
      if (llmCtx) ruling = await llmJudge(llmCtx, c, dims, exhibits, debate, meta, docs);
      let guarded = guardRuling(ruling ?? rulesRuling, idx);
      let overridden = false;
      if (guarded.verdict !== scoring.verdict) {
        // The verdict band is a pure function of the evidence-capped score. An LLM that
        // disagrees with the arithmetic is discarded in favour of the deterministic ruling.
        overridden = true;
        guarded = guardRuling(rulesRuling, idx);
      }
      const audit = buildCitationAudit(
        collectClaimRecords({ dimensions: dims, exhibits, debate, ruling: guarded }),
      );
      let confidence = scoring.confidence;
      if (!audit.passed) confidence = downgradeConfidence(confidence);
      guarded = { ...guarded, confidence, claims_verified: guarded.claims_verified };
      state.ruling = guarded;
      state.audit = audit;
      state.scoring = { ...scoring, confidence };
      state.judge_verdict_overridden = overridden;
      return { done: false };
    }

    case 'finalize': {
      const scoring = state.scoring;
      const audit = state.audit;
      const ruling = state.ruling;
      if (!scoring || !audit || !ruling) throw new Error('Finalize reached before all stages completed');
      const docs = await loadDocs(run.id);
      usage.evidence_docs = docs.length;
      const usedLlm = run.engine !== 'rules' && (usage.llm_calls ?? 0) > 0;
      const engineMeta = usedLlm
        ? { id: run.engine, label: run.engine_label, is_rules: false }
        : { id: 'rules', label: 'Rules engine · deterministic, keyless', is_rules: true };
      if (!usedLlm) env.engineOverride = { id: 'rules', label: engineMeta.label };
      const dims = scoring.dimensions;
      const sorted = [...dims].sort((a, b) => b.score - a.score);
      const strengths = sorted.slice(0, 3).map((d) => `${d.name} — ${d.score}/100`);
      const riskExhibits = (state.exhibits ?? []).filter((e) => e.kind === 'risk_signal');
      const risks = [
        ...[...dims].sort((a, b) => a.score - b.score).slice(0, 3).map((d) => `${d.name} — ${d.score}/100${d.cap_applied ? ' (capped: uncited)' : ''}`),
        ...riskExhibits.slice(0, 2).map((e) => e.title),
      ];
      const sourceCounts = new Map<string, { source: string; label: string; count: number }>();
      for (const d of docs) {
        const entry = sourceCounts.get(d.source) ?? { source: d.source, label: d.source_label, count: 0 };
        entry.count += 1;
        sourceCounts.set(d.source, entry);
      }
      const evidence_by_source = Array.from(sourceCounts.values()).sort((a, b) => b.count - a.count);
      const capDims = dims.filter((d) => d.cap_applied);
      const uncitedDims = dims.filter((d) => d.evidence.length === 0);
      const statuses = state.source_status ?? [];
      const skipped = statuses.filter((s) => s.status === 'skipped');
      const errored = statuses.filter((s) => s.status === 'error');
      const limitations: string[] = [];
      if (!usedLlm) {
        limitations.push(
          'Deliberation ran on Auditova’s deterministic rules engine because no LLM provider key is configured. Scores are transparent heuristics over the retrieved evidence, not a language-model judgement.',
        );
      }
      for (const s of skipped) limitations.push(`${s.label} was skipped: ${s.note ?? 'not configured'}.`);
      for (const s of errored) limitations.push(`${s.label} returned an error during collection: ${s.note ?? 'unknown error'}.`);
      if (uncitedDims.length > 0) {
        limitations.push(
          `${uncitedDims.length} dimension(s) had no verified external citation (${uncitedDims.map((d) => d.name).join(', ')}); ${capDims.length} of them were capped at 30/100.`,
        );
      }
      limitations.push(
        'Evidence is a point-in-time sample of public sources retrieved during this hearing. Search rankings, snippets and pages change; re-run before making a high-stakes decision.',
      );
      limitations.push(
        'Retrieved pages are treated as claims by their authors, not as ground truth. Auditova verifies that quotes appear in the cited source; it does not verify that the source itself is correct.',
      );
      const retrievalAudit = state.retrieval?.audit;
      for (const note of retrievalAudit?.limitations ?? []) {
        if (!limitations.includes(note)) limitations.push(note);
      }
      const summary = executiveSummaryRules({
        caseInput: c,
        verdict: scoring.verdict,
        finalScore: scoring.final_score,
        rawScore: scoring.raw_score,
        confidence: scoring.confidence,
        dimensions: dims,
        groundingRate: audit.grounding_rate,
        capCount: capDims.length,
        evidenceCount: docs.length,
        engineLabel: engineMeta.label,
      });
      const exhibits = state.exhibits ?? [];
      const payload: ReportPayload = {
        version: 1,
        generated_at: new Date().toISOString(),
        engine: engineMeta,
        case: c,
        intake: state.intake ?? buildIntakeRules(c),
        ...(retrievalAudit ? { retrieval_audit: retrievalAudit } : {}),
        executive_summary: summary,
        verdict: scoring.verdict,
        score: scoring.final_score,
        raw_score: scoring.raw_score,
        confidence: scoring.confidence,
        strengths,
        risks,
        scoring,
        exhibits,
        competitors: exhibits.filter((e) => e.kind === 'competitor'),
        pain_points: exhibits.filter((e) => e.kind === 'pain_point'),
        signals: exhibits.filter((e) => e.kind === 'pricing_signal' || e.kind === 'demand_signal' || e.kind === 'market_signal'),
        debate: state.debate ?? emptyDebate(),
        ruling,
        citation_audit: audit,
        sources_queried: statuses,
        evidence_by_source,
        limitations,
        judge_verdict_overridden: Boolean(state.judge_verdict_overridden),
      };
      state.report = payload;
      await execute(
        `insert into audit_reports
           (run_id, case_id, user_id, verdict, score, raw_score, confidence, summary, engine, engine_label, report,
            grounding_rate, verified_citations, unverified_citations, total_citations, evidence_count)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14,$15,$16)
         on conflict (run_id) do update set
           verdict = excluded.verdict, score = excluded.score, raw_score = excluded.raw_score, confidence = excluded.confidence,
           summary = excluded.summary, engine = excluded.engine, engine_label = excluded.engine_label, report = excluded.report,
           grounding_rate = excluded.grounding_rate, verified_citations = excluded.verified_citations,
           unverified_citations = excluded.unverified_citations, total_citations = excluded.total_citations,
           evidence_count = excluded.evidence_count`,
        [
          run.id,
          run.case_id,
          run.user_id,
          scoring.verdict,
          scoring.final_score,
          scoring.raw_score,
          scoring.confidence,
          summary,
          engineMeta.id,
          engineMeta.label,
          JSON.stringify(payload),
          audit.grounding_rate,
          audit.verified,
          audit.unverified + audit.missing_source,
          audit.total_citations,
          docs.length,
        ],
      );
      await execute(`update cases set status = 'ready', updated_at = now() where id = $1 and latest_run_id = $2`, [run.case_id, run.id]);
      await recordEvent('audit_completed', run.user_id, {
        run_id: run.id,
        verdict: scoring.verdict,
        score: scoring.final_score,
        engine: engineMeta.id,
        plan: run.plan,
        evidence: docs.length,
        grounding_rate: audit.grounding_rate,
      });
      return { done: true };
    }

    default: {
      const round = isRebuttalStep(key);
      if (round !== null) {
        const dims = state.dimensions ?? [];
        const exhibits = state.exhibits ?? [];
        const debate = state.debate ?? emptyDebate();
        let rt = null;
        if (llmCtx) rt = await llmRebuttal(llmCtx, c, dims, round, debate, await loadDocs(run.id));
        if (!rt) rt = rebuttalRoundRules({ caseInput: c, dimensions: dims, exhibits, round });
        state.debate = {
          opening: debate.opening,
          rounds: [...debate.rounds.filter((r) => r.round !== round), rt].sort((a, b) => a.round - b.round),
        };
        return { done: false };
      }
      throw new Error(`Unknown pipeline step: ${key}`);
    }
  }
}

// ── Runner ───────────────────────────────────────────────────────────────────

interface ClaimedRun {
  run: RunRecord;
  state: RunState;
}

async function claimRun(runId: string): Promise<ClaimedRun | null> {
  if (!/^[0-9a-f-]{36}$/i.test(runId)) return null;
  const row = await queryOne(
    `update audit_runs
        set status = 'running',
            started_at = coalesce(started_at, now()),
            lease_until = now() + ($2 || ' seconds')::interval,
            heartbeat_at = now(),
            current_step = coalesce(steps -> (step_index) ->> 'key', current_step)
      where id = $1
        and status in ('queued', 'running')
        and (lease_until is null or lease_until < now())
      returning ${RUN_COLUMNS}, state`,
    [runId, String(LEASE_SECONDS)],
  );
  if (!row) return null;
  return { run: mapRunRow(row), state: ((row as Record<string, unknown>).state ?? {}) as RunState };
}

/**
 * Advance a run by up to `maxSteps` steps. Safe to call concurrently: the DB
 * lease guarantees only one worker executes a step at a time.
 */
export async function advanceRun(runId: string, opts: { maxSteps?: number } = {}): Promise<RunRecord | null> {
  const maxSteps = Math.max(1, opts.maxSteps ?? 1);
  let stepsRun = 0;
  while (stepsRun < maxSteps) {
    const claimed = await claimRun(runId);
    if (!claimed) return getRunRecord(runId);
    const { run } = claimed;
    const state = claimed.state;
    const step = run.steps[run.step_index];
    if (!step) {
      // Nothing left to execute but the run is not marked complete — fail loudly rather than spin.
      await execute(
        `update audit_runs set status = 'failed', error = $2, lease_until = null where id = $1 and status in ('queued','running')`,
        [runId, 'Run has no remaining steps but was not finalized'],
      );
      await execute(`update cases set status = case when exists (select 1 from audit_reports rep where rep.case_id = $1) then 'ready' else 'failed' end where id = $1 and latest_run_id = $2`, [run.case_id, runId]);
      await refundAuditQuota(runId, run.user_id, 'run_inconsistent');
      return getRunRecord(runId);
    }
    const usage: RunUsage = { ...initialUsage(), ...(run.usage ?? {}) };
    const env: StepEnv = { run, state, usage };
    try {
      const { done } = await runStep(step.key, env);
      const nextIndex = Math.min(run.steps.length, run.step_index + 1);
      const progress = done ? 100 : Math.min(99, Math.round((nextIndex / run.steps.length) * 100));
      const nextKey = run.steps[nextIndex]?.key ?? null;
      await execute(
        `update audit_runs
            set step_index = $2, progress = $3, current_step = $4, state = $5::jsonb, usage = $6::jsonb,
                attempts = 0, error = null, lease_until = null, heartbeat_at = now(),
                engine = coalesce($7, engine), engine_label = coalesce($8, engine_label),
                status = $9,
                completed_at = case when $9 = 'completed' then now() else completed_at end
          where id = $1 and status = 'running'`,
        [
          runId,
          nextIndex,
          progress,
          done ? null : nextKey,
          JSON.stringify(state),
          JSON.stringify(usage),
          env.engineOverride?.id ?? null,
          env.engineOverride?.label ?? null,
          done ? 'completed' : 'running',
        ],
      );
      if (done) return getRunRecord(runId);
      stepsRun += 1;
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      const attempts = run.attempts + 1;
      console.error(`[runner] step ${step.key} failed for run ${runId} (attempt ${attempts}):`, message);
      if (attempts >= MAX_STEP_ATTEMPTS) {
        await execute(
          `update audit_runs set status = 'failed', error = $2, attempts = $3, lease_until = null, heartbeat_at = now()
            where id = $1 and status in ('queued', 'running')`,
          [runId, message, attempts],
        );
        await execute(
          `update cases set status = case when exists (select 1 from audit_reports rep where rep.case_id = $1) then 'ready' else 'failed' end
            where id = $1 and latest_run_id = $2`,
          [run.case_id, runId],
        );
        await refundAuditQuota(runId, run.user_id, 'run_failed');
        await recordEvent('audit_failed', run.user_id, { run_id: runId, step: step.key, error: message });
        return getRunRecord(runId);
      }
      await execute(
        `update audit_runs set attempts = $2, error = $3, lease_until = null, heartbeat_at = now() where id = $1`,
        [runId, attempts, message],
      );
      return getRunRecord(runId);
    }
  }
  return getRunRecord(runId);
}

export async function getRunRecord(runId: string): Promise<RunRecord | null> {
  const row = await queryOne(`select ${RUN_COLUMNS} from audit_runs where id = $1`, [runId]);
  return row ? mapRunRow(row) : null;
}

/** Cancel an active run and refund its credit. Returns the updated run. */
export async function cancelRun(runId: string, userId: string, reason = 'cancelled_by_user'): Promise<RunRecord | null> {
  const row = await queryOne(
    `update audit_runs
        set status = 'cancelled', error = $3, lease_until = null, heartbeat_at = now(), completed_at = now()
      where id = $1 and user_id = $2 and status in ('queued', 'running')
      returning ${RUN_COLUMNS}`,
    [runId, userId, reason],
  );
  if (!row) return null;
  const run = mapRunRow(row);
  await execute(
    `update cases set status = case when exists (select 1 from audit_reports rep where rep.case_id = $1) then 'ready' else 'draft' end, updated_at = now()
      where id = $1 and latest_run_id = $2`,
    [run.case_id, runId],
  );
  await refundAuditQuota(runId, userId, reason);
  await recordEvent('audit_cancelled', userId, { run_id: runId });
  return run;
}

/** Cron sweep: resume stale runs and time out zombies. */
export async function sweepStaleRuns(limit = 10): Promise<{ recovered: string[]; zombies: number }> {
  const zombies = await query<{ id: string; user_id: string; case_id: string }>(
    `update audit_runs
        set status = 'failed', error = 'Hearing timed out', lease_until = null, heartbeat_at = now()
      where status in ('queued', 'running')
        and created_at < now() - interval '2 hours'
        and (lease_until is null or lease_until < now())
      returning id, user_id, case_id`,
  );
  for (const z of zombies) {
    await execute(
      `update cases set status = case when exists (select 1 from audit_reports rep where rep.case_id = $1) then 'ready' else 'failed' end
        where id = $1 and latest_run_id = $2`,
      [z.case_id, z.id],
    );
    await refundAuditQuota(z.id, z.user_id, 'run_timeout');
    await recordEvent('audit_timed_out', z.user_id, { run_id: z.id });
  }
  const stale = await query<{ id: string; user_id: string }>(
    `select id, user_id from audit_runs
      where status in ('queued', 'running')
        and (lease_until is null or lease_until < now())
        and created_at >= now() - interval '2 hours'
      order by case plan when 'ultra' then 0 when 'pro' then 1 else 2 end, created_at asc
      limit $1`,
    [limit],
  );
  const recovered: string[] = [];
  for (const row of stale) {
    await advanceRun(row.id, { maxSteps: 2 });
    recovered.push(row.id);
  }
  return { recovered, zombies: zombies.length };
}
