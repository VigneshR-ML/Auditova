// Strict relevance gate for evidence retrieval. Every source must score
// ≥ MIN_CONFIDENCE (0.7) against the Validated Idea Brief on three axes:
//
//   confidence = 0.35 × ICP match + 0.35 × problem/claim relevance + 0.30 × concrete evidence
//
// Snippet-only pages (content under 300 chars or not fully scraped) have their
// evidence component capped and the confidence discounted so they can never
// survive. When an LLM provider is configured it grades the three axes; without
// one, a deterministic heuristic does — and the audit says so honestly.

import type { IdeaBrief, RetrievalFacet } from '@/lib/types';
import { detectLlm, llmJson, type LlmConfig } from '@/lib/ai/provider';
import { briefBlock } from './brief';
import { cleanText, keywordStem } from '@/lib/utils/text';

export const MIN_CONFIDENCE = 0.7;
export const GATE_WEIGHTS = { icp: 0.35, problem: 0.35, evidence: 0.3 } as const;
export const SNIPPET_EVIDENCE_CAP = 0.35;
export const SNIPPET_CONFIDENCE_FACTOR = 0.85;
export const FULL_CONTENT_MIN_CHARS = 300;

export interface GateDoc {
  title: string;
  url: string;
  content: string;
  source: string;
}

export interface GateInput {
  brief: IdeaBrief;
  facet: RetrievalFacet;
  doc: GateDoc;
  full_scrape?: boolean;
  /** Explicit LLM config; undefined means detect from env, null disables LLM grading. */
  llm?: LlmConfig | null;
}

export interface GateResult {
  icp: number;
  problem: number;
  evidence: number;
  confidence: number;
  passed: boolean;
  grader: 'llm' | 'heuristic';
  snippet_only: boolean;
  signals: string[];
  advice_penalty: boolean;
  excerpt: string;
  reason?: string;
  llm_attempted: boolean;
  llm_usage?: { input_tokens: number; output_tokens: number };
}

const STOP = new Set(
  `a an the and or but if then than that this these those of to in on for with without from by at as is are was were be been being it its their there here they them we our us you your i my me he she his her not no yes do does did done have has had having can could should would will just about into over under again more most some such only own same so too very s t don now up down out off why how what when where which who whom while because before after above below between through during until against among across per via etc using use used helps help helping make makes making made build builds building built create creates creating created get gets getting got run runs running powered based simple simply easier easy better best new next like unlike hand hands day days week weeks month months year years time times take takes taking took give gives giving gave want wants wanted need needs needed look looks looking let lets put puts thing things way ways lot lots really actually still even ever never always often usually quite pretty`.split(/\s+/).filter(Boolean),
);

const GENERIC = new Set([
  'business', 'businesses', 'company', 'companies', 'customer', 'customers', 'people', 'users', 'user',
  'tool', 'tools', 'platform', 'software', 'service', 'services', 'solution', 'solutions', 'product',
  'products', 'startup', 'startups', 'market', 'markets', 'complaint', 'complaints', 'workaround',
  'alternatives', 'alternative', 'pricing', 'price', 'prices', 'growth', 'size', 'failure', 'postmortem',
  'mortem', 'lessons', 'lesson', 'evidence', 'survey', 'benchmark', 'data', 'study', 'studies', 'report',
  'reports', 'frustrated', 'recommendation', 'recommendations', 'switching', 'comparison', 'forecast',
  'cagr', 'billion', 'million', 'willing', 'budget', 'expensive', 'failed', 'shut', 'wrong', 'churn',
  'statistics', 'tips', 'guide', 'small', 'large', 'medium', 'new', 'modern', 'simple', 'best', 'top',
  'good', 'great', 'more', 'less', 'very', 'much', 'many', 'most', 'other', 'others', 'something',
  'anything', 'everything', 'really', 'actually', 'maybe', 'probably', 'usually', 'generally', 'often',
  'information', 'details', 'detail', 'example', 'examples', 'review', 'reviews', 'overview', 'article',
  'blog', 'post', 'posts', 'page', 'pages', 'site', 'website', 'online', 'free', 'paid', 'pay', 'paying',
  'charge', 'charging', 'cost', 'costs', 'worth', 'value', 'option', 'options', 'feature', 'features',
]);

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

interface TermIndex {
  exact: Set<string>;
  prefixes: Set<string>;
}

function indexText(text: string): TermIndex {
  const exact = new Set<string>();
  const prefixes = new Set<string>();
  const raw = String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9+#'-]*/g) ?? [];
  for (const tokenRaw of raw) {
    const token = tokenRaw.replace(/^['-]+|['-]+$/g, '');
    if (token.length < 3 || /^\d+$/.test(token)) continue;
    const stem = keywordStem(token);
    if (!stem || stem.length < 3) continue;
    exact.add(stem);
    if (stem.length >= 5) prefixes.add(stem.slice(0, 5));
  }
  return { exact, prefixes };
}

function hasTerm(idx: TermIndex, stem: string): boolean {
  if (idx.exact.has(stem)) return true;
  return stem.length >= 5 && idx.prefixes.has(stem.slice(0, 5));
}

function termStems(text: string, max = 12): string[] {
  const raw = String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9+#]*/g) ?? [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const word of raw) {
    if (word.length < 3 || /^\d+$/.test(word)) continue;
    if (STOP.has(word) || GENERIC.has(word)) continue;
    const stem = keywordStem(word);
    if (!stem || stem.length < 3 || seen.has(stem)) continue;
    seen.add(stem);
    out.push(stem);
    if (out.length >= max) break;
  }
  return out;
}

function coverage(terms: string[], idx: TermIndex): number {
  if (terms.length === 0) return 0;
  let hits = 0;
  for (const t of terms) if (hasTerm(idx, t)) hits += 1;
  return hits / terms.length;
}

export interface EvidenceSignalDef {
  id: string;
  re: RegExp;
}

/** Concrete-evidence signals. Generic advice matches none of these. */
export const EVIDENCE_SIGNALS: EvidenceSignalDef[] = [
  {
    id: 'price',
    re: /(?:[$€£₹]\s?\d[\d,.]*|\b\d[\d,.]*\s?(?:usd|eur|gbp|inr|dollars?|per\s+(?:month|seat|user|year)|a\s+(?:month|year)|\/mo\b|\/month|\/yr\b))/i,
  },
  {
    id: 'pricing_terms',
    re: /\b(?:pricing|price[sd]?|per\s+seat|subscription|billing|free\s+tier|paid\s+plan|annual\s+plan)\b/i,
  },
  {
    id: 'numbers',
    re: /(?:\b\d+(?:\.\d+)?\s?(?:%|percent|x\b|k\b|m\b|bn\b|million|billion|hours?|days?|weeks?|months?|years?|customers?|users?|companies|accounts|clients?)\b|\b\d{1,3}(?:,\d{3})+\b)/i,
  },
  {
    id: 'firsthand',
    re: /(?:\b(?:i|we)\s+(?:tried|tested|used|paid|bought|switched|moved|cancelled|canceled|signed\s+up|subscribed|left|churned|hate|love|struggle|struggled|spent|wasted|built|run|ran|manage|managed|renewed|refuse)\b|\b(?:my|our)\s+(?:team|company|agency|firm|clinic|practice|clients?|customers?|budget|boss|staff)\b|\b(?:i've|we've)\s+(?:been|tried|paid|used|spent|switched|seen)\b)/i,
  },
  {
    id: 'study',
    re: /\b(?:survey|study|research|report|postmortem|post-mortem|shut(?:ting)?\s+down|shutdown|sunset(?:ted)?|failed|failure|acquired|acquisition|layoffs?|bankrupt(?:cy)?|filed\s+for)\b/i,
  },
  {
    id: 'comparison',
    re: /\b(?:alternatives?|competitors?|compared?\s+(?:to|with)|switching\s+from|switched\s+from|migrated\s+(?:from|to)|vs\.?|versus|instead\s+of|replaced|replacing)\b/i,
  },
  {
    id: 'complaint',
    re: /\b(?:too\s+expensive|overpriced|frustrat(?:ing|ed)|annoying|waste\s+of\s+(?:time|money)|buggy|slow|missing\s+(?:feature|features)|wish\s+(?:it|they)|worst|terrible|awful|broken|doesn'?t\s+work|does\s+not\s+work|nightmare|painful|clunky|outdated|ripoff|rip-off)\b/i,
  },
];

export const ADVICE_RE =
  /(?:\b(?:\d+\s+)?(?:best\s+practices|tips(?:\s+and\s+tricks)?|ways\s+to|steps\s+to|ultimate\s+guide|complete\s+guide|beginners?\s+guide|how\s+to\s+(?:start|build|grow|choose|pick|scale)|things\s+to\s+consider|what\s+to\s+look\s+for|in\s+today'?s\s+(?:fast-paced|competitive)|checklist\s+for)\b|(?:^|\s)\d{1,2}\s+(?:best|top|ways|tips|things|reasons)\b)/i;

export interface HeuristicAxes {
  icp: number;
  problem: number;
  evidence: number;
  signals: string[];
  advice_penalty: boolean;
}

/** Deterministic axis scores (no LLM, no snippet penalty applied). */
export function heuristicGateAxes(input: Pick<GateInput, 'brief' | 'facet' | 'doc'>): HeuristicAxes {
  const { brief, facet, doc } = input;
  const content = String(doc.content || '');
  const title = String(doc.title || '');
  const titleIdx = indexText(title);
  const docIdx = indexText(`${title}\n${content}`);

  // ── ICP match: exact persona/role/company-type overlap ────────────────────
  const icpTerms = termStems(brief.icp, 10);
  let icp = 0.35;
  if (icpTerms.length > 0) {
    let bodyHits = 0;
    let titleHits = 0;
    for (const t of icpTerms) {
      if (hasTerm(docIdx, t)) bodyHits += 1;
      if (hasTerm(titleIdx, t)) titleHits += 1;
    }
    icp = 0.65 * (bodyHits / icpTerms.length) + 0.35 * (titleHits / icpTerms.length);
    // A source that never names any part of the stated buyer/company type is
    // not evidence for this idea, even when it contains prices, complaints or
    // broad category language. This prevents generic pages and unrelated
    // community posts from crossing the weighted gate on evidence signals
    // alone.
    if (icpTerms.length >= 2 && bodyHits === 0) icp = 0.05;
    else if (icpTerms.length >= 3 && bodyHits === 1 && titleHits === 0) icp = Math.min(icp, 0.2);
  }

  // ── Problem / claim relevance ─────────────────────────────────────────────
  const problemTerms = termStems(`${brief.problem} ${brief.current_workaround}`, 12);
  const claimTerms = facet.facet === 'claim' ? termStems(brief.key_claims.join(' '), 8) : [];
  const facetTerms = termStems(facet.query, 8);
  const directP = coverage(problemTerms.length >= 2 ? problemTerms : [...problemTerms, ...claimTerms], docIdx);
  const facetCov = coverage(facetTerms, docIdx);
  let problem: number;
  if (problemTerms.length === 0 && claimTerms.length === 0 && facetTerms.length === 0) problem = 0.35;
  else if (problemTerms.length === 0 && claimTerms.length === 0) problem = 0.3 + 0.55 * facetCov;
  else problem = 0.6 * directP + 0.4 * facetCov;
  problem = clamp01(problem);

  // ── Concrete evidence vs generic advice ───────────────────────────────────
  const sample = `${title}\n${content}`;
  const signals: string[] = [];
  for (const sig of EVIDENCE_SIGNALS) {
    if (sig.re.test(sample)) signals.push(sig.id);
  }
  let evidence = Math.min(1, 0.08 + 0.23 * signals.length);
  const advicePenalty = ADVICE_RE.test(sample);
  if (advicePenalty) {
    evidence = Math.max(0, evidence - (signals.length <= 1 ? 0.25 : 0.2));
  }

  return {
    icp: round3(clamp01(icp)),
    problem: round3(clamp01(problem)),
    evidence: round3(clamp01(evidence)),
    signals,
    advice_penalty: advicePenalty,
  };
}

/**
 * Pick the most evidence-dense sentence from the content, returned as an exact
 * substring so the citation guard can verify it verbatim.
 */
export function extractExcerpt(content: string): string {
  const text = String(content || '');
  if (!text.trim()) return '';
  const re = /[^.!?\n]+[.!?]?/g;
  let best: { start: number; end: number; score: number } | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const raw = m[0];
    const trimmed = raw.trim();
    if (trimmed.length < 25) continue;
    let score = 0;
    for (const sig of EVIDENCE_SIGNALS) if (sig.re.test(trimmed)) score += 2;
    if (/\d/.test(trimmed)) score += 1;
    if (/\b(?:because|but|however|so|after)\b/i.test(trimmed)) score += 0.2;
    if (trimmed.length >= 60 && trimmed.length <= 320) score += 0.5;
    const lead = raw.length - raw.trimStart().length;
    const start = m.index + lead;
    const end = start + trimmed.length;
    if (!best || score > best.score) best = { start, end, score };
  }
  if (!best) return text.trim().slice(0, 320);
  const end = Math.min(best.end, best.start + 360);
  const slice = text.slice(best.start, end).trim();
  return slice.length >= 12 ? slice : text.trim().slice(0, 320);
}

function combine(icp: number, problem: number, evidence: number, snippetOnly: boolean): { confidence: number; passed: boolean; evidenceUsed: number } {
  const evidenceUsed = snippetOnly ? Math.min(evidence, SNIPPET_EVIDENCE_CAP) : evidence;
  let raw = GATE_WEIGHTS.icp * icp + GATE_WEIGHTS.problem * problem + GATE_WEIGHTS.evidence * evidenceUsed;
  if (snippetOnly) raw *= SNIPPET_CONFIDENCE_FACTOR;
  const confidence = round3(clamp01(raw));
  return { confidence, passed: confidence >= MIN_CONFIDENCE, evidenceUsed };
}

const GATE_SYSTEM =
  'You are a strict relevance gate for startup evidence research. Score how directly a source serves one facet query of a validated idea brief. ' +
  'Be conservative: generic listicles, SEO filler, and pages about a different audience or problem must score below 0.5. ' +
  'Return only a JSON object with numeric fields icp_match, problem_relevance, evidence_strength (each 0 to 1) and a short reason.';

function buildGatePrompt(input: GateInput): string {
  // Relevance grading runs in parallel across scraped hits. Keep this prompt
  // small enough for Groq's shared TPM limit; the deterministic gate still
  // receives the complete document below, while the model only needs the
  // title and a representative passage to judge the three axes.
  const content = String(input.doc.content || '').replace(/\s+/g, ' ').trim().slice(0, 2600);
  return [
    'VALIDATED IDEA BRIEF',
    briefBlock(input.brief),
    '',
    `FACET (${input.facet.facet}): ${input.facet.query}`,
    input.facet.rationale ? `Facet rationale: ${input.facet.rationale}` : '',
    '',
    'SOURCE',
    `URL: ${input.doc.url}`,
    `Title: ${input.doc.title}`,
    `Content: ${content}`,
    '',
    'Score each axis from 0 to 1:',
    '- icp_match: exact match to the stated ICP (role, company type, size). Generic or unrelated audiences score low.',
    '- problem_relevance: directly addresses this problem/claim or facet question, not a tangential topic.',
    '- evidence_strength: concrete evidence (prices, numbers, first-hand experience, survey/study/postmortem, pricing or competitor comparisons) rather than generic advice.',
    'Return JSON: {"icp_match":0..1,"problem_relevance":0..1,"evidence_strength":0..1,"reason":"..."}',
  ]
    .filter((line) => line !== '')
    .join('\n');
}

function num01(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return clamp01(value);
  return null;
}

/**
 * Grade a document against the brief and facet. Uses the configured LLM when
 * available (falling back to the deterministic heuristic on any failure), then
 * applies the snippet-only penalty and the hard ≥ 0.7 threshold.
 */
export async function gradeDocument(input: GateInput): Promise<GateResult> {
  const content = String(input.doc.content || '').trim();
  const full = input.full_scrape ?? content.length >= FULL_CONTENT_MIN_CHARS;
  const snippetOnly = !full || content.length < FULL_CONTENT_MIN_CHARS;
  const excerpt = extractExcerpt(content);
  const axes = heuristicGateAxes(input);

  const cfg = input.llm === undefined ? detectLlm() : input.llm;
  let llmAttempted = false;
  if (cfg) {
    llmAttempted = true;
    try {
      const res = await llmJson({
        system: GATE_SYSTEM,
        user: buildGatePrompt(input),
        maxTokens: 180,
        temperature: 0,
        timeoutMs: 25_000,
        config: cfg,
      });
      if (res) {
        const data = (res.data && typeof res.data === 'object' ? res.data : {}) as Record<string, unknown>;
        const nested = (data.scores && typeof data.scores === 'object' ? data.scores : data) as Record<string, unknown>;
        const icp = num01(nested.icp_match ?? nested.icp);
        const problem = num01(nested.problem_relevance ?? nested.problem);
        const evidence = num01(nested.evidence_strength ?? nested.evidence);
        if (icp !== null && problem !== null && evidence !== null) {
          const combined = combine(round3(icp), round3(problem), round3(evidence), snippetOnly);
          return {
            icp: round3(icp),
            problem: round3(problem),
            evidence: round3(evidence),
            confidence: combined.confidence,
            passed: combined.passed,
            grader: 'llm',
            snippet_only: snippetOnly,
            signals: axes.signals,
            advice_penalty: axes.advice_penalty,
            excerpt,
            reason: typeof nested.reason === 'string' ? cleanText(nested.reason).slice(0, 300) : undefined,
            llm_attempted: true,
            llm_usage: res.usage,
          };
        }
      }
    } catch (err) {
      console.warn('[gate] LLM grading failed, falling back to heuristic:', err instanceof Error ? err.message : err);
    }
  }

  const combined = combine(axes.icp, axes.problem, axes.evidence, snippetOnly);
  return {
    icp: axes.icp,
    problem: axes.problem,
    evidence: axes.evidence,
    confidence: combined.confidence,
    passed: combined.passed,
    grader: 'heuristic',
    snippet_only: snippetOnly,
    signals: axes.signals,
    advice_penalty: axes.advice_penalty,
    excerpt,
    llm_attempted: llmAttempted,
  };
}
