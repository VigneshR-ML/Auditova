// Retrieval pipeline: brief decomposition → domain-scoped discovery → full-page
// scrape → strict relevance gate (≥ 0.70) → iterative gap refinement (≤ 2
// retries) → founder-link gating → retrieval audit. All state is plain JSON so
// it persists in `audit_runs.state.retrieval` between resumable steps, and all
// I/O goes through injectable deps so the whole flow is hermetically testable.

import { getPlan } from '@/lib/plans';
import type {
  CaseInput,
  IdeaBrief,
  PlanId,
  RetrievalAttempt,
  RetrievalAudit,
  RetrievalFacet,
  RunBudget,
  RunUsage,
  SourceStatus,
} from '@/lib/types';
import { detectLlm, type LlmConfig } from '@/lib/ai/provider';
import { canonicalUrl } from '@/lib/utils/url';
import {
  SOURCE_LABELS,
  detectWebProvider,
  redditConfigured,
  type ResearchDoc,
} from './adapters';
import { resolveResearchBrief } from './brief';
import { buildFacets, buildGapFacets, type FacetKind } from './facets';
import { MIN_CONFIDENCE, gradeDocument, type GateInput, type GateResult } from './gate';
import {
  scrapeDiscoveryHit,
  type ScrapeResult,
  type ScrapeVia,
} from './scrape';
import {
  searchScopedFacet,
  type BackendOutcome,
  type DiscoveryHit,
  type ScopedSearchResult,
} from './scoped-search';

/** Minimum surviving sources the refinement loop aims for. */
export const TARGET_SURVIVORS = 4;
/** Maximum refinement passes after the initial attempt. */
export const MAX_RETRIES = 2;
/** Full-page content shorter than this is treated as an unscrapable page. */
export const MIN_SCRAPED_CHARS = 80;

const SEARCH_CONCURRENCY = 2;
const SCRAPE_CONCURRENCY = 3;
const WEB_PROVIDERS = new Set(['exa', 'tavily', 'brave', 'serper']);
const KEYLESS_NOTE =
  'keyless domain sources (Hacker News, Reddit/PullPush, GitHub, Product Hunt, Wikipedia, arXiv, PubMed where relevant)';

export type RetrievalPhase = 'discovery' | 'evaluation' | 'builders' | 'finalized';

export interface RetrievalState {
  version: 1;
  brief: IdeaBrief;
  brief_used: 'validated_brief' | 'case_derived';
  /** Base facets decomposed from the brief (4–6 by plan). */
  facets: RetrievalFacet[];
  /** Facets used for the attempt currently being evaluated. */
  active_facets: RetrievalFacet[];
  phase: RetrievalPhase;
  /** Hits discovered for the current attempt, awaiting scrape + gate. */
  pending: DiscoveryHit[];
  /** Queries that produced the current attempt. */
  current_queries: string[];
  /** Canonical URLs already discovered (never re-evaluated). */
  seen_urls: string[];
  /** Canonical URLs that passed the gate and were persisted. */
  saved_urls: string[];
  attempts: RetrievalAttempt[];
  retries: number;
  survivors: number;
  dropped_count: number;
  below_floor_count: number;
  providers: string[];
  outcomes: BackendOutcome[];
  scrape_modes: ScrapeVia[];
  gate_graders: ('llm' | 'heuristic')[];
  facet_survivors: Record<string, number>;
  link_survivors: number;
  link_dropped: number;
  link_below_floor: number;
  survivors_below_target: boolean;
  audit?: RetrievalAudit;
}

export interface PipelineDeps {
  search: (facet: RetrievalFacet, limit?: number) => Promise<ScopedSearchResult>;
  scrape: (hit: DiscoveryHit, facet: RetrievalFacet) => Promise<ScrapeResult>;
  gate: (input: GateInput) => Promise<GateResult>;
  saveDocs: (docs: ResearchDoc[]) => Promise<number>;
}

export interface StageContext {
  deps: PipelineDeps;
  usage: RunUsage;
  budget: RunBudget;
}

export interface DefaultRetrievalDepsOptions {
  saveDocs: (docs: ResearchDoc[]) => Promise<number>;
  usage: RunUsage;
  maxLlmCalls: number;
  plan?: PlanId;
  /** undefined → detect from env; null → force the deterministic heuristic gate. */
  llm?: LlmConfig | null;
  overrides?: Partial<PipelineDeps>;
}

/**
 * Default dependencies: domain-scoped search (provider when keyed, keyless
 * otherwise), Firecrawl-or-safe-fetch scraping, the LLM-or-heuristic gate with
 * call-budget accounting, and doc persistence.
 */
export function createDefaultRetrievalDeps(opts: DefaultRetrievalDepsOptions): PipelineDeps {
  let reservedLlmCalls = 0;
  const isFree = opts.plan === 'free';
  const base: PipelineDeps = {
    search: (facet, limit = 6) => searchScopedFacet(facet, isFree ? Math.min(limit, 3) : limit, isFree ? 'lite' : 'auto'),
    scrape: (hit) => scrapeDiscoveryHit({ ...hit, source: hit.source }),
    gate: async (input) => {
      const requested =
        input.llm === undefined
          ? opts.llm === undefined
            ? detectLlmSafe()
            : opts.llm
          : input.llm;
      const committed = (opts.usage.llm_calls ?? 0) + reservedLlmCalls;
      // Retrieval can grade many hits. Keep a small per-run ceiling so a free
      // or low-quota provider cannot hold the hearing lease while repeatedly
      // attempting one call per search result. Courtroom stages still use the
      // remaining model budget after retrieval.
      const retrievalLlmCap = Math.min(opts.maxLlmCalls, 8);
      const allowed = requested && committed < retrievalLlmCap ? requested : null;
      if (allowed) reservedLlmCalls += 1;
      try {
        const result = await gradeDocument({ ...input, llm: allowed });
        if (result.llm_attempted) {
          opts.usage.llm_calls = (opts.usage.llm_calls ?? 0) + 1;
          const u = result.llm_usage;
          if (u) {
            opts.usage.input_tokens = (opts.usage.input_tokens ?? 0) + u.input_tokens;
            opts.usage.output_tokens = (opts.usage.output_tokens ?? 0) + u.output_tokens;
          }
        }
        return result;
      } finally {
        if (allowed) reservedLlmCalls = Math.max(0, reservedLlmCalls - 1);
      }
    },
    saveDocs: opts.saveDocs,
  };
  return { ...base, ...(opts.overrides ?? {}) };
}

function detectLlmSafe(): LlmConfig | null {
  try {
    return detectLlm();
  } catch {
    return null;
  }
}

// ── Helpers ──────────────────────────────────────────────────────────────────

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= items.length) return;
      results[index] = await fn(items[index]!, index);
    }
  });
  await Promise.all(workers);
  return results;
}

function addUnique(list: string[], value: string): void {
  if (value && !list.includes(value)) list.push(value);
}

function canonicalHttpUrl(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return null;
  return canonicalUrl(trimmed);
}

function mergeOutcomes(existing: BackendOutcome[], incoming: BackendOutcome[]): BackendOutcome[] {
  const byId = new Map<string, BackendOutcome>();
  for (const o of existing) byId.set(o.id, { ...o });
  for (const o of incoming) {
    const prev = byId.get(o.id);
    if (!prev) {
      byId.set(o.id, { ...o });
      continue;
    }
    prev.count += o.count;
    if (o.error) {
      prev.error = prev.error ?? o.error;
    }
    if (o.skipped) prev.skipped = true;
    if (o.note && !prev.note) prev.note = o.note;
    if (o.label && !prev.label) prev.label = o.label;
  }
  return Array.from(byId.values());
}

function docKindForFacet(facet: FacetKind): string {
  switch (facet) {
    case 'pain':
      return 'pain';
    case 'competitor':
      return 'competitor';
    case 'market':
      return 'market';
    default:
      return 'other';
  }
}

function summarizeScrape(modes: ScrapeVia[]): RetrievalAudit['scrape'] {
  const firecrawl = modes.includes('firecrawl');
  const extractor = modes.includes('fetch') || modes.includes('api');
  if (firecrawl && extractor) return 'mixed';
  if (firecrawl) return 'firecrawl';
  if (extractor) return 'fetch';
  return 'none';
}

// ── Initialisation ───────────────────────────────────────────────────────────

export function initRetrieval(c: CaseInput, planId: PlanId): RetrievalState {
  const { brief, source } = resolveResearchBrief(c);
  const facets = buildFacets(brief, planId);
  return {
    version: 1,
    brief,
    brief_used: source,
    facets,
    active_facets: [],
    phase: 'discovery',
    pending: [],
    current_queries: [],
    seen_urls: [],
    saved_urls: [],
    attempts: [],
    retries: 0,
    survivors: 0,
    dropped_count: 0,
    below_floor_count: 0,
    providers: [],
    outcomes: [],
    scrape_modes: [],
    gate_graders: [],
    facet_survivors: {},
    link_survivors: 0,
    link_dropped: 0,
    link_below_floor: 0,
    survivors_below_target: false,
  };
}

// ── Discovery helpers ────────────────────────────────────────────────────────

async function searchFacets(
  facets: RetrievalFacet[],
  deps: PipelineDeps,
): Promise<{ hits: DiscoveryHit[]; outcomes: BackendOutcome[]; providers: string[] }> {
  const settled = await mapLimit(facets, SEARCH_CONCURRENCY, async (facet): Promise<ScopedSearchResult> => {
    try {
      return await deps.search(facet, 6);
    } catch (err) {
      return {
        hits: [],
        providers: [],
        outcomes: [
          {
            id: 'search',
            label: 'Scoped search',
            count: 0,
            error: err instanceof Error ? err.message : String(err),
          },
        ],
      };
    }
  });
  const hits: DiscoveryHit[] = [];
  let outcomes: BackendOutcome[] = [];
  const providers: string[] = [];
  for (const result of settled) {
    if (!result) continue;
    hits.push(...(result.hits ?? []));
    outcomes = mergeOutcomes(outcomes, result.outcomes ?? []);
    for (const p of result.providers ?? []) addUnique(providers, p);
  }
  return { hits, outcomes, providers };
}

function absorbSearchResult(
  state: RetrievalState,
  searched: { hits: DiscoveryHit[]; outcomes: BackendOutcome[]; providers: string[] },
): DiscoveryHit[] {
  state.outcomes = mergeOutcomes(state.outcomes, searched.outcomes);
  for (const p of searched.providers) addUnique(state.providers, p);
  const seen = new Set(state.seen_urls);
  const fresh: DiscoveryHit[] = [];
  for (const hit of searched.hits) {
    const canon = canonicalHttpUrl(hit.url);
    if (!canon || seen.has(canon)) continue;
    seen.add(canon);
    state.seen_urls.push(canon);
    fresh.push({ ...hit, canonical_url: canon });
  }
  return fresh;
}

// ── Stage 1: discovery (facet queries) ───────────────────────────────────────

export async function runDiscoveryStage(
  existing: RetrievalState | undefined,
  c: CaseInput,
  planId: PlanId,
  ctx: StageContext,
): Promise<RetrievalState> {
  const state = existing ?? initRetrieval(c, planId);
  if (state.phase !== 'discovery') return state;
  const { deps, usage, budget } = ctx;
  const remaining = Math.max(0, budget.queries - (usage.queries ?? 0));
  const facets = state.facets.slice(0, remaining);
  const searched = await searchFacets(facets, deps);
  usage.queries = (usage.queries ?? 0) + facets.length;
  state.active_facets = facets;
  state.current_queries = facets.map((f) => f.query);
  state.pending = absorbSearchResult(state, searched);
  state.phase = 'evaluation';
  return state;
}

// ── Stage 2: evaluation (scrape → gate → refine) ─────────────────────────────

function facetForHit(state: RetrievalState, hit: DiscoveryHit): RetrievalFacet {
  return (
    state.active_facets.find((f) => f.id === hit.facet_id) ??
    state.facets.find((f) => f.id === hit.facet_id) ?? {
      id: hit.facet_id,
      facet: hit.facet_kind,
      query: hit.content_hint || hit.title || hit.url,
      domains: [],
    }
  );
}

/** Map a gap facet id (`gap_<baseId>_<retry>_<n>`) back to its base facet. */
function baseFacetIdFor(state: RetrievalState, facetId: string): string {
  if (state.facets.some((f) => f.id === facetId)) return facetId;
  let best: string | null = null;
  for (const f of state.facets) {
    if (facetId.startsWith(`gap_${f.id}_`) && (!best || f.id.length > best.length)) best = f.id;
  }
  return best ?? facetId;
}

type HitOutcome =
  | { status: 'dropped' }
  | { status: 'below_floor' }
  | { status: 'survivor'; doc: ResearchDoc; confidence: number; facetId: string };

async function evaluateHit(
  state: RetrievalState,
  hit: DiscoveryHit,
  deps: PipelineDeps,
  facetOverride?: RetrievalFacet,
): Promise<HitOutcome> {
  const facet = facetOverride ?? facetForHit(state, hit);
  let scrape: ScrapeResult;
  try {
    scrape = await deps.scrape(hit, facet);
  } catch (err) {
    console.warn('[retrieval] scrape failed for', hit.url, err instanceof Error ? err.message : err);
    return { status: 'dropped' };
  }
  const content = String(scrape?.content ?? '').trim();
  if (!scrape || !scrape.ok || content.length < MIN_SCRAPED_CHARS) return { status: 'dropped' };
  const via: ScrapeVia = scrape.via === 'firecrawl' ? 'firecrawl' : scrape.via === 'api' ? 'api' : 'fetch';
  state.scrape_modes.push(via);

  const title = String(scrape.title || hit.title || hit.url).trim().slice(0, 300) || hit.url;
  let gate: GateResult;
  try {
    gate = await deps.gate({
      brief: state.brief,
      facet,
      doc: { title, url: hit.url, content, source: hit.source },
      full_scrape: true,
    });
  } catch (err) {
    console.warn('[retrieval] gate failed for', hit.url, err instanceof Error ? err.message : err);
    state.gate_graders.push('heuristic');
    return { status: 'below_floor' };
  }
  state.gate_graders.push(gate.grader === 'llm' ? 'llm' : 'heuristic');
  if (!gate.passed || gate.confidence < MIN_CONFIDENCE) return { status: 'below_floor' };

  const excerpt = (gate.excerpt || content.slice(0, 320)).slice(0, 600);
  const baseFacetId = baseFacetIdFor(state, hit.facet_id);
  const doc: ResearchDoc = {
    source: hit.source,
    source_label: hit.source_label || SOURCE_LABELS[hit.source] || hit.source,
    url: hit.url,
    title,
    author: hit.author ?? null,
    published_at: hit.published_at ?? null,
    snippet: excerpt,
    content,
    kind: docKindForFacet(facet.facet),
    query: facet.query,
    relevance: gate.confidence,
    metadata: {
      gate: {
        confidence: gate.confidence,
        icp_match: gate.icp,
        problem_relevance: gate.problem,
        evidence_strength: gate.evidence,
        grader: gate.grader,
        snippet_only: gate.snippet_only,
        signals: gate.signals,
        advice_penalty: gate.advice_penalty,
        ...(gate.reason ? { reason: gate.reason } : {}),
      },
      facet: { id: baseFacetId, kind: facet.facet, query: facet.query },
      scrape: { via, final_url: scrape.final_url ?? null },
      excerpt,
      ...(hit.source === 'user_link' ? { user_link: true } : {}),
    },
  };
  return { status: 'survivor', doc, confidence: gate.confidence, facetId: baseFacetId };
}

interface EvaluationCounts {
  discovered: number;
  scraped: number;
  dropped: number;
  belowFloor: number;
  survivors: number;
}

async function evaluateHits(
  state: RetrievalState,
  hits: DiscoveryHit[],
  deps: PipelineDeps,
  opts: { facetOverride?: RetrievalFacet; countFacets?: boolean } = {},
): Promise<EvaluationCounts> {
  if (hits.length === 0) return { discovered: 0, scraped: 0, dropped: 0, belowFloor: 0, survivors: 0 };
  const outcomes = await mapLimit(hits, SCRAPE_CONCURRENCY, (hit) => evaluateHit(state, hit, deps, opts.facetOverride));
  let dropped = 0;
  let belowFloor = 0;
  const passed: Extract<HitOutcome, { status: 'survivor' }>[] = [];
  for (const outcome of outcomes) {
    if (outcome.status === 'dropped') dropped += 1;
    else if (outcome.status === 'below_floor') belowFloor += 1;
    else passed.push(outcome);
  }
  const saved = new Set(state.saved_urls);
  const fresh: Extract<HitOutcome, { status: 'survivor' }>[] = [];
  for (const outcome of passed) {
    const canon = canonicalHttpUrl(outcome.doc.url);
    if (!canon || saved.has(canon)) continue;
    saved.add(canon);
    state.saved_urls.push(canon);
    fresh.push(outcome);
  }
  fresh.sort((a, b) => b.confidence - a.confidence || a.doc.url.localeCompare(b.doc.url));
  if (fresh.length > 0) await deps.saveDocs(fresh.map((o) => o.doc));
  if (opts.countFacets !== false) {
    for (const outcome of fresh) {
      state.facet_survivors[outcome.facetId] = (state.facet_survivors[outcome.facetId] ?? 0) + 1;
    }
  }
  const scraped = outcomes.length - dropped;
  return {
    discovered: hits.length,
    scraped,
    dropped,
    belowFloor,
    survivors: fresh.length,
  };
}

export async function runEvaluationStage(existing: RetrievalState, ctx: StageContext): Promise<RetrievalState> {
  const state = existing;
  if (state.phase !== 'evaluation') return state;
  const { deps, usage, budget } = ctx;

  while (state.phase === 'evaluation') {
    const hits = state.pending;
    const counts = await evaluateHits(state, hits, deps);
    state.survivors += counts.survivors;
    state.dropped_count += counts.dropped;
    state.below_floor_count += counts.belowFloor;
    state.attempts.push({
      attempt: state.attempts.length + 1,
      queries: [...state.current_queries],
      discovered: counts.discovered,
      scraped: counts.scraped,
      survivors: counts.survivors,
      dropped: counts.dropped,
      below_floor: counts.belowFloor,
    });
    state.pending = [];
    state.retries = Math.max(0, state.attempts.length - 1);

    if (state.survivors >= TARGET_SURVIVORS) break;
    if (state.retries >= MAX_RETRIES) break;
    const remaining = Math.max(0, budget.queries - (usage.queries ?? 0));
    if (remaining <= 0) break;
    const gapFacets = buildGapFacets({
      brief: state.brief,
      facets: state.facets,
      facetSurvivors: state.facet_survivors,
      retryIndex: state.retries,
    }).slice(0, remaining);
    if (gapFacets.length === 0) break;

    usage.queries = (usage.queries ?? 0) + gapFacets.length;
    const searched = await searchFacets(gapFacets, deps);
    state.active_facets = gapFacets;
    state.current_queries = gapFacets.map((f) => f.query);
    state.pending = absorbSearchResult(state, searched);
  }

  state.phase = 'builders';
  return state;
}

// ── Stage 3: builder links + audit finalize ──────────────────────────────────

function normalizeLinks(links: string[], maxLinks: number): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of links ?? []) {
    const trimmed = String(raw || '').trim();
    const canon = canonicalHttpUrl(trimmed);
    if (!canon || seen.has(canon)) continue;
    seen.add(canon);
    out.push(trimmed);
    if (out.length >= maxLinks) break;
  }
  return out;
}

export async function runBuildersStage(
  existing: RetrievalState,
  c: CaseInput,
  planId: PlanId,
  ctx: StageContext,
): Promise<RetrievalState> {
  const state = existing;
  if (state.phase === 'finalized') return state;
  const { deps } = ctx;

  // Founder-provided links pass through the same scrape + ≥ 0.70 gate.
  const plan = getPlan(planId);
  const links = normalizeLinks(Array.isArray(c.links) ? c.links : [], plan.maxLinks).filter((url) => {
    const canon = canonicalHttpUrl(url);
    return Boolean(canon) && !state.saved_urls.includes(canon!);
  });
  if (links.length > 0) {
    const facet: RetrievalFacet = {
      id: 'user_link',
      facet: 'claim',
      query: state.brief.key_claims[0] || state.brief.solution,
      domains: [],
      rationale: 'Founder-provided link, gated against the Validated Idea Brief',
    };
    const hits: DiscoveryHit[] = links.map((url) => ({
      facet_id: 'user_link',
      facet_kind: 'claim',
      source: 'user_link',
      source_label: SOURCE_LABELS.user_link ?? 'User-provided link',
      url,
      canonical_url: canonicalHttpUrl(url) ?? url,
      title: url,
    }));
    const counts = await evaluateHits(state, hits, deps, { facetOverride: facet, countFacets: false });
    state.link_survivors += counts.survivors;
    state.link_dropped += counts.dropped;
    state.link_below_floor += counts.belowFloor;
  }

  state.survivors_below_target = state.survivors + state.link_survivors < TARGET_SURVIVORS;
  state.audit = buildAudit(state);
  state.phase = 'finalized';
  return state;
}

function buildLimitations(state: RetrievalState, totalSurvivors: number): string[] {
  const limitations: string[] = [];
  const graded = state.gate_graders.length;
  const llmGraded = state.gate_graders.filter((g) => g === 'llm').length;
  const heuristicGraded = graded - llmGraded;
  if (graded > 0 && llmGraded === 0) {
    limitations.push(
      'Relevance gating ran on Auditova’s deterministic heuristic because no LLM provider was available for this hearing. Every surviving source still had to score at least 0.70 against the Validated Idea Brief, but the three-axis grading is rule-based rather than model-graded.',
    );
  } else if (heuristicGraded > 0) {
    limitations.push(
      `${heuristicGraded} of ${graded} graded source(s) were scored by the deterministic heuristic fallback (LLM budget exhausted or grading failed) rather than the model grader.`,
    );
  }
  const usedProviderSearch = state.providers.some((p) => WEB_PROVIDERS.has(p)) || Boolean(detectWebProvider());
  if (!usedProviderSearch) {
    limitations.push(
      `No web search API key was configured, so facet queries ran on ${KEYLESS_NOTE}. G2, Capterra, industry analyst reports and major news domains were not searched.`,
    );
  }
  const below = state.below_floor_count + state.link_below_floor;
  const dropped = state.dropped_count + state.link_dropped;
  if (below > 0 || dropped > 0) {
    limitations.push(
      `${below} scraped source(s) scored below the ${MIN_CONFIDENCE.toFixed(2)} relevance threshold and were dropped; ${dropped} more could not be scraped or carried too little readable text.`,
    );
  }
  if (totalSurvivors < TARGET_SURVIVORS) {
    limitations.push(
      `Only ${totalSurvivors} source(s) passed the ${MIN_CONFIDENCE.toFixed(2)} relevance gate (target: ${TARGET_SURVIVORS}) after ${state.attempts.length} retrieval attempt(s); evidence coverage is sparse and uncited dimensions are capped at 30/100.`,
    );
  }
  return limitations;
}

function buildAudit(state: RetrievalState): RetrievalAudit {
  const totalSurvivors = state.survivors + state.link_survivors;
  return {
    brief_used: state.brief_used,
    brief: state.brief,
    min_confidence: MIN_CONFIDENCE,
    facets: state.facets,
    attempts: state.attempts,
    survivors: totalSurvivors,
    dropped_count: state.dropped_count + state.link_dropped,
    below_floor_count: state.below_floor_count + state.link_below_floor,
    retries: state.retries,
    survivors_below_target: totalSurvivors < TARGET_SURVIVORS,
    providers: [...state.providers],
    scrape: summarizeScrape(state.scrape_modes),
    limitations: buildLimitations(state, totalSurvivors),
  };
}

// ── Source status aggregation ─────────────────────────────────────────────────

/** Aggregate retrieval outcomes into the SourceStatus list shown in reports. */
export function retrievalStatuses(state: RetrievalState | undefined | null): SourceStatus[] {
  if (!state) return [];
  const statuses: SourceStatus[] = [];
  const usedProviderSearch = state.providers.some((p) => WEB_PROVIDERS.has(p)) || Boolean(detectWebProvider());

  for (const outcome of state.outcomes) {
    let status: SourceStatus['status'];
    if (outcome.skipped && outcome.count === 0) status = 'skipped';
    else if (outcome.count > 0) status = 'ok';
    else if (outcome.error) status = 'error';
    else status = 'empty';
    let note: string | undefined;
    if (status === 'skipped') note = outcome.note || 'skipped';
    else if (outcome.error) note = outcome.error.slice(0, 220);
    else if (outcome.note) note = outcome.note;
    statuses.push({
      id: outcome.id,
      label: outcome.label || SOURCE_LABELS[outcome.id] || outcome.id,
      status,
      count: outcome.count,
      ...(note ? { note } : {}),
    });
  }

  if (!usedProviderSearch) {
    statuses.push({
      id: 'web_search',
      label: 'Web search API',
      status: 'skipped',
      count: 0,
      note: `No web search API key configured; facet queries ran on ${KEYLESS_NOTE}`,
    });
    if (!state.outcomes.some((o) => o.id === 'reddit') && !redditConfigured()) {
      statuses.push({
        id: 'reddit',
        label: SOURCE_LABELS.reddit ?? 'Reddit',
        status: 'skipped',
        count: 0,
        note: 'Reddit OAuth not configured (REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET)',
      });
    }
  }

  const scrapedPages = state.scrape_modes.filter((m) => m === 'firecrawl' || m === 'fetch').length;
  const apiDocs = state.scrape_modes.filter((m) => m === 'api').length;
  const scrapeMode = summarizeScrape(state.scrape_modes);
  if (scrapedPages > 0) {
    const modeNote =
      scrapeMode === 'mixed'
        ? 'Firecrawl and the built-in safe extractor were both used'
        : scrapeMode === 'firecrawl'
          ? 'Scraped with Firecrawl (main-content markdown)'
          : 'Scraped with the built-in SSRF-safe extractor';
    statuses.push({
      id: 'scrape',
      label: 'Full-page scrape',
      status: 'ok',
      count: scrapedPages + apiDocs,
      note: apiDocs > 0 ? `${modeNote}; ${apiDocs} source(s) used full text from keyless APIs` : modeNote,
    });
  } else {
    statuses.push({
      id: 'scrape',
      label: 'Full-page scrape',
      status: 'skipped',
      count: apiDocs,
      note:
        apiDocs > 0
          ? 'No external pages were scraped; evaluated sources came from keyless APIs with full text'
          : 'No pages were scraped because no scrapeable results were found',
    });
  }

  const graded = state.gate_graders.length;
  const survivors = state.survivors + state.link_survivors;
  const heuristicGraded = state.gate_graders.filter((g) => g === 'heuristic').length;
  const graderNote =
    graded === 0
      ? ''
      : heuristicGraded === 0
        ? 'model-graded'
        : heuristicGraded === graded
          ? 'deterministic heuristic'
          : 'model + heuristic fallback';
  statuses.push({
    id: 'relevance_gate',
    label: `Relevance gate (≥ ${MIN_CONFIDENCE.toFixed(2)})`,
    status: graded === 0 ? 'skipped' : survivors > 0 ? 'ok' : 'empty',
    count: survivors,
    note:
      graded === 0
        ? 'No scraped source reached the relevance gate'
        : `${survivors} of ${graded} full-page source(s) passed (${graderNote})`,
  });

  return statuses;
}
