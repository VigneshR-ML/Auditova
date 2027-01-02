// Deterministic courtroom "rules engine". It produces the exact same artefact
// shapes as the LLM path — exhibits, 14 dimension scores, debate and ruling —
// using only retrieved documents and the founder's own filing. Every external
// assertion carries a verbatim quote pulled from a stored document so the
// citation-faithfulness guard can independently verify it. Nothing here invents
// statistics, customers or market figures.

import type {
  ArgumentPoint,
  CaseInput,
  Confidence,
  DebateRound,
  DebateTranscript,
  DimensionScore,
  EvidenceRef,
  Exhibit,
  ExhibitKind,
  Intake,
  JudgeReason,
  JudgeRuling,
  SideBrief,
  Verdict,
} from '@/lib/types';
import { clampScore, dimensionBand, dimensionConfig, dimensionConfig as cfgOf, DIMENSIONS, EVIDENCE_CAP } from './scoring';
import { isOnTopic } from '@/lib/research/relevance';
import type { GuardDoc } from './verify';

export interface RuleDoc extends GuardDoc {
  id?: string;
  author?: string | null;
  snippet?: string | null;
  published_at?: string | null;
  kind?: string;
  relevance?: number;
  query?: string | null;
  metadata?: Record<string, unknown>;
}

type DocKind = ExhibitKind | 'other';

function onTopic(doc: RuleDoc): boolean {
  return isOnTopic(doc);
}

// ── Text primitives ──────────────────────────────────────────────────────────

export function tokenizeLower(text: string): string[] {
  return (text.toLowerCase().match(/[a-z0-9][a-z0-9'-]*/g) ?? []).map((t) => t.replace(/^['-]+|['-]+$/g, ''));
}

export function cleanForQuote(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Split source text into quotable sentences WITHOUT altering their wording. */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const block of text.split(/\n+/)) {
    const cleaned = cleanForQuote(block);
    if (!cleaned) continue;
    const parts = cleaned.split(/(?<=[.!?])\s+(?=[A-Z0-9"'“(])/);
    for (const p of parts) {
      const s = p.trim();
      if (s.length >= 24 && s.length <= 420) out.push(s);
      else if (s.length > 420) {
        // Chunk very long sentences at word boundaries, keeping verbatim substrings.
        let rest = s;
        while (rest.length > 420) {
          let cut = rest.lastIndexOf(' ', 380);
          if (cut < 100) cut = 380;
          out.push(rest.slice(0, cut).trim());
          rest = rest.slice(cut).trim();
        }
        if (rest.length >= 24) out.push(rest);
      }
    }
  }
  return out;
}

export function cueHit(cue: string, tokens: string[], lower: string): boolean {
  if (cue.includes(' ') || cue.includes('$')) return lower.includes(cue.toLowerCase());
  const c = cue.toLowerCase();
  if (c.length <= 3) return tokens.includes(c);
  // Prefix match tolerates inflections (frustrat → frustrated/frustrating).
  const stem = c.endsWith('e') && c.length > 4 ? c.slice(0, -1) : c;
  return tokens.some((t) => t.startsWith(stem));
}

export function cueScore(text: string, cues: string[]): number {
  const tokens = tokenizeLower(text);
  const lower = text.toLowerCase();
  let hits = 0;
  for (const cue of cues) if (cueHit(cue, tokens, lower)) hits++;
  return hits;
}

export function matchedCues(text: string, cues: string[]): string[] {
  const tokens = tokenizeLower(text);
  const lower = text.toLowerCase();
  return cues.filter((cue) => cueHit(cue, tokens, lower));
}

/**
 * Pick the most relevant verbatim sentence from a document. The returned quote
 * is always an exact substring of the document's content (or snippet), which is
 * what makes the citation guard meaningful.
 */
export function pickQuote(doc: RuleDoc, cues: string[] = []): string {
  const source = doc.content || doc.snippet || doc.title;
  const sentences = splitSentences(source);
  if (sentences.length === 0) {
    const fallback = cleanForQuote(source || doc.title);
    return fallback.slice(0, 280).trim() || doc.title;
  }
  let best = sentences[0]!;
  let bestScore = -Infinity;
  for (const s of sentences) {
    const hits = cueScore(s, cues);
    const len = s.length;
    const lenPenalty = len >= 50 && len <= 260 ? 1.5 : len < 40 ? -1.5 : -0.5;
    const score = hits * 3 + lenPenalty;
    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return best.length > 320 ? best.slice(0, 317).replace(/\s+\S*$/, '') : best;
}

function truncateTitle(title: string, max = 92): string {
  return title.length <= max ? title : `${title.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

// ── Classification ───────────────────────────────────────────────────────────

const PAIN_CUES = [
  'frustrat', 'annoy', 'pain', 'struggle', 'hate', 'manual', 'manually', 'waste', 'expensive', 'broken',
  'difficult', 'nightmare', 'headache', 'tedious', 'overwhelm', 'burnout', 'repetitive', 'clunky',
  'confusing', 'stuck', 'sucks', 'problem', 'issue', 'wish', 'cannot', "can't", 'lack', 'missing',
];
const STRONG_PAIN_CUES = [
  'frustrat', 'annoy', 'hate', 'nightmare', 'headache', 'painful', 'struggle', 'waste', 'tedious',
  'overwhelm', 'burnout', 'broken', 'clunky', 'sucks', 'manually', 'spreadsheet',
];
const PRICING_CUES = [
  'pricing', 'price', 'per month', 'per seat', 'per user', 'subscription', 'free plan', 'paid plan',
  'billing', 'costs', 'cost', 'usd', 'monthly', 'annually', 'enterprise plan', 'starter plan', '$',
];
const COMPETITOR_CUES = [
  'alternative', 'alternatives', 'competitor', 'competitors', 'versus', 'vs', 'compare', 'comparison',
  'similar to', 'best ', 'top ', 'software', 'platform', 'tool', 'app', 'review', 'reviews', 'open source',
];
const MARKET_CUES = [
  'market', 'industry', 'billion', 'million', 'forecast', 'cagr', 'growth', 'growing', 'funding',
  'investment', 'revenue', 'sector', 'spending', 'adoption', 'statista', 'report', 'survey',
];
const RISK_CUES = [
  'fail', 'failed', 'failure', 'shut down', 'shutdown', 'layoff', 'lawsuit', 'regulat', 'ban', 'risk',
  'saturated', 'crowded', 'churn', 'hard to', 'barrier', 'decline', 'warning', 'breach', 'scam', 'controvers',
];
const DEMAND_CUES = [
  'show hn', 'launch', 'launched', 'i built', 'we built', 'waitlist', 'customers', 'users', 'growth',
  'revenue', 'funding', 'raised', 'milestone', 'asked', 'ask hn', 'recommend', 'looking for', 'need a tool',
];
const URGENCY_CUES = [
  'deadline', 'urgent', 'immediately', 'asap', 'fine', 'penalty', 'penalties', 'lawsuit', 'regulat',
  'compliance', 'mandatory', 'required', 'audit', 'outage', 'breach', 'legal', 'shutdown', 'ban', 'now',
  'right away', 'before', 'risk of', 'failure',
];
const FREQUENCY_CUES = [
  'every day', 'daily', 'weekly', 'every week', 'constantly', 'often', 'recurring', 'monthly', 'every month',
  'repeatedly', 'each time', 'every time', 'routine', 'hourly', 'always', 'frequent', 'per day', 'per week',
  'hours', 'weeks',
];
const MANDATORY_CUES = [
  'mandatory', 'required by law', 'regulation', 'regulatory', 'compliance', 'must comply', 'legal requirement',
  'fine', 'penalty', 'hipaa', 'gdpr', 'soc 2', 'sox', 'osha', 'fda', 'sec', 'audit requirement', 'tax',
  'license', 'licensing', 'contractual', 'legal obligation', 'mandated',
];
const DEFENSIBILITY_CUES = [
  'proprietary', 'patent', 'network effect', 'exclusive', 'data moat', 'moat', 'switching cost', 'lock-in',
  'integration', 'regulat', 'license', 'certification', 'community', 'liquidity', 'brand', 'dataset',
];
const GROWTH_CUES = [
  'growth', 'growing', 'grew', 'cagr', 'forecast', 'funding', 'raised', 'investment', 'expanding', 'boom',
  'surge', 'adoption', 'tailwind', 'shift', 'projected', 'billion', 'million', 'increasing', 'demand',
];
const SIZE_CUES = [
  'market size', 'billion', 'million', 'trillion', 'tam', 'addressable', 'spending', 'forecast', 'cagr',
  'market was', 'market is', 'industry', 'sector', 'statista', 'grand view', 'mordor', 'gartner', 'projected',
];
const SCALE_CUES = [
  'automation', 'automated', 'self-serve', 'self serve', 'api', 'platform', 'software', 'integrat',
  'scalable', 'cloud', 'subscription', 'onboarding', 'saas', 'instant', 'template', 'productized',
];
const BEHAVIOR_CUES = [
  'workflow', 'switch', 'alternative', 'replace', 'spreadsheet', 'existing tool', 'integration', 'instead of',
  'currently use', 'migrate', 'adopt', 'replace', 'manual process', 'copy and paste',
];
const INCUMBENT_CUES = [
  'underserved', 'ignored', 'too small', 'niche', 'overlooked', 'not built for', "doesn't support",
  'no support for', 'abandoned', 'sunset', 'discontinued', 'enterprise-only', 'enterprise only', 'too expensive for',
  'focus on enterprise', 'neglected', 'lack of', 'small business', 'small businesses', 'independent',
];
const GAP_CUES = [
  'lack', 'missing', 'gap', 'limited', 'doesn’t', "doesn't", 'no tool', 'no single', 'fragment', 'underserved',
  'only', 'confusing', 'outdated', 'not designed', 'manual', 'spreadsheet', 'cumbersome',
];

export function classifyDoc(doc: Pick<RuleDoc, 'source' | 'title' | 'content' | 'kind' | 'query'>): DocKind {
  const hint = doc.kind ?? '';
  const text = `${doc.title} ${doc.content}`;
  const lower = text.toLowerCase();
  const risk = cueScore(text, RISK_CUES);
  const pain = cueScore(text, PAIN_CUES);
  const strongPain = cueScore(text, STRONG_PAIN_CUES);
  const pricing = cueScore(text, PRICING_CUES);
  const market = cueScore(text, MARKET_CUES);
  const demand = cueScore(text, DEMAND_CUES);
  const competitor = cueScore(text, COMPETITOR_CUES);
  const hasMoney = /(?:\$|€|£)\s?\d[\d,.]*|\b\d[\d,.]*\s?(?:usd|eur|gbp)\b|\b(?:usd|eur)\s?\d/i.test(text);

  if (doc.source === 'github') return 'competitor';
  if (doc.source === 'producthunt') return demand > 0 ? 'demand_signal' : 'competitor';
  if (doc.source === 'wikipedia' || doc.source === 'arxiv') return 'market_signal';

  if (doc.source === 'hn' || doc.source === 'reddit' || doc.source === 'reddit_archive') {
    if (hint === 'demand_signal' || /\bshow hn\b|\blaunch/i.test(lower)) {
      if (strongPain >= 2 && !/\bshow hn\b/i.test(lower)) return 'pain_point';
      return 'demand_signal';
    }
    if (strongPain >= 1 || pain >= 2) return 'pain_point';
    if (risk >= 2) return 'risk_signal';
    return hint === 'competitor' ? 'competitor' : 'demand_signal';
  }

  // Open web / user links
  if (hasMoney || pricing >= 2) {
    if (hint === 'pricing' || hasMoney) return 'pricing_signal';
  }
  if (hint === 'pain' && (pain >= 1 || strongPain >= 1 || /\b(problem|challenge|struggle|pain)\b/i.test(lower))) return 'pain_point';
  if (risk >= 2 && hint !== 'competitor') return 'risk_signal';
  if (hint === 'competitor' || competitor >= 2) {
    if (risk >= 3 && hint !== 'competitor') return 'risk_signal';
    return 'competitor';
  }
  if (hint === 'pricing' || hasMoney) return 'pricing_signal';
  if (hint === 'market' || market >= 2) return 'market_signal';
  if (pain >= 2 && strongPain >= 1) return 'pain_point';
  if (risk >= 3) return 'risk_signal';
  if (demand >= 1) return 'demand_signal';
  return 'other';
}

// ── Intake ───────────────────────────────────────────────────────────────────

function firstSentence(text: string, max = 260): string {
  const cleaned = cleanForQuote(text);
  if (!cleaned) return '';
  const m = cleaned.match(/^.{20,360}?[.!?](?=\s|$)/);
  const s = m ? m[0] : cleaned;
  return s.length > max ? `${s.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : s;
}

export function buildIntakeRules(c: CaseInput): Intake {
  const customer = cleanForQuote(c.customer) || 'Not specified in the filing';
  const problem = firstSentence(c.description) || cleanForQuote(c.one_liner);
  const price = cleanForQuote(c.price_point);
  return {
    problem,
    customer,
    offer: cleanForQuote(c.one_liner) || cleanForQuote(c.description).slice(0, 200),
    wedge: firstSentence(c.founder_advantage) || 'No distinct wedge stated in the filing.',
    business_model: cleanForQuote(c.business_model) || 'Not specified',
    price_point: price || 'Not specified',
    hypotheses: [
      `${customer} experiences the problem described often enough to change behaviour.`,
      price ? `${customer} will pay ${price} for the proposed solution.` : `${customer} will pay for the proposed solution at the stated price.`,
      'The idea can reach its first customers through a repeatable, affordable channel.',
    ],
    riskiest_assumption: !c.customer.trim()
      ? 'The buyer is not named, so demand cannot be tested against a real segment.'
      : !price
        ? `That ${customer} will pay for this without a validated price point.`
        : `That ${customer} feels this pain urgently enough to pay ${price}.`,
  };
}

// ── Exhibit mining ───────────────────────────────────────────────────────────

export interface ExhibitMiningInput {
  caseInput: CaseInput;
  docs: RuleDoc[];
  maxExhibits?: number;
}

function strengthFor(doc: RuleDoc, hits: number): Exhibit['strength'] {
  const community = doc.source === 'hn' || doc.source === 'reddit' || doc.source === 'reddit_archive';
  const rel = doc.relevance ?? 0.5;
  if ((community && hits >= 2) || rel >= 0.55) return 'strong';
  if (community || rel >= 0.3 || hits >= 1) return 'moderate';
  return 'weak';
}

export function mineExhibitsRules(input: ExhibitMiningInput): Exhibit[] {
  const { caseInput } = input;
  const docs = input.docs.filter(onTopic);
  const keywords = Array.from(
    new Set(tokenizeLower(`${caseInput.one_liner} ${caseInput.description} ${caseInput.customer}`).filter((t) => t.length > 3)),
  ).slice(0, 20);
  const customerWord = tokenizeLower(caseInput.customer).slice(0, 4).join(' ') || 'the target customer';
  const byKind = new Map<DocKind, RuleDoc[]>();
  for (const doc of docs) {
    const k = classifyDoc(doc);
    const list = byKind.get(k) ?? [];
    list.push(doc);
    byKind.set(k, list);
  }
  for (const list of byKind.values()) {
    list.sort((a, b) => (b.relevance ?? 0) - (a.relevance ?? 0));
  }

  const exhibits: Exhibit[] = [];
  const push = (doc: RuleDoc, kind: ExhibitKind, title: string, detail: string, cues: string[], hits: number) => {
    const quote = pickQuote(doc, cues);
    if (!quote || quote.length < 8) return;
    exhibits.push({
      id: `EX-${String(exhibits.length + 1).padStart(2, '0')}`,
      kind,
      title,
      detail,
      strength: strengthFor(doc, hits),
      evidence: [{ code: doc.code, quote }],
      grounded: false,
      citations: [],
      unverified_count: 0,
      primary_url: doc.url,
      platform: doc.source_label,
    });
  };

  // Pain points
  for (const doc of (byKind.get('pain_point') ?? []).slice(0, 4)) {
    const hits = cueScore(`${doc.title} ${doc.content}`, STRONG_PAIN_CUES);
    push(
      doc,
      'pain_point',
      `Friction voiced: ${truncateTitle(doc.title.replace(/^Comment on:\s*/i, ''))}`,
      `A ${doc.source_label} record gives first-hand or reported evidence of friction relevant to ${customerWord}. Read the cited excerpt in full before relying on it.`,
      PAIN_CUES,
      Math.max(1, hits),
    );
  }

  // Demand signals
  for (const doc of (byKind.get('demand_signal') ?? []).slice(0, 3)) {
    const hits = cueScore(`${doc.title} ${doc.content}`, DEMAND_CUES);
    push(
      doc,
      'demand_signal',
      `Demand chatter: ${truncateTitle(doc.title)}`,
      `A ${doc.source_label} item shows builders or buyers active in an adjacent space. It is a demand signal, not proof that this specific offer has a market.`,
      DEMAND_CUES,
      Math.max(1, hits),
    );
  }

  // Competitors / substitutes
  const compLimit = /* slots for competitors */ Math.min(5, (byKind.get('competitor') ?? []).length);
  for (const doc of (byKind.get('competitor') ?? []).slice(0, compLimit)) {
    const hits = keywords.filter((k) => `${doc.title} ${doc.content}`.toLowerCase().includes(k)).length;
    push(
      doc,
      'competitor',
      `Existing option: ${truncateTitle(doc.title)}`,
      `A public ${doc.source_label} listing shows a product, repository or comparison in the idea's neighbourhood. Treat it as an alternative or substitute the buyer could choose instead.`,
      COMPETITOR_CUES,
      hits + 1,
    );
  }

  // Pricing signals
  for (const doc of (byKind.get('pricing_signal') ?? []).slice(0, 2)) {
    push(
      doc,
      'pricing_signal',
      `Price signal: ${truncateTitle(doc.title)}`,
      `This ${doc.source_label} source publishes pricing or cost information. Use the cited excerpt as a reference point; verify current terms on the source page.`,
      PRICING_CUES,
      2,
    );
  }

  // Market signals
  for (const doc of (byKind.get('market_signal') ?? []).slice(0, 3)) {
    push(
      doc,
      'market_signal',
      `Market context: ${truncateTitle(doc.title)}`,
      `Background or market framing from ${doc.source_label}. Context only — it does not by itself establish demand for this offer.`,
      MARKET_CUES,
      1,
    );
  }

  // Risk signals
  for (const doc of (byKind.get('risk_signal') ?? []).slice(0, 2)) {
    push(
      doc,
      'risk_signal',
      `Risk flag: ${truncateTitle(doc.title)}`,
      `Language in this ${doc.source_label} source signals execution, adoption or category risk that weighs against the pitch.`,
      RISK_CUES,
      2,
    );
  }

  const cap = input.maxExhibits ?? 16;
  return exhibits.slice(0, cap);
}

// ── Dimension scoring ────────────────────────────────────────────────────────

export interface DimensionScoringInput {
  caseInput: CaseInput;
  intake: Intake;
  docs: RuleDoc[];
  exhibits: Exhibit[];
}


function cueEvidence(docs: RuleDoc[], cues: string[], limit: number, allowKinds: DocKind[] = []): { refs: EvidenceRef[]; docCount: number } {
  const scored = docs
    .filter(onTopic)
    .map((doc) => {
      const kind = classifyDoc(doc);
      const hits = cueScore(`${doc.title} ${doc.content}`, cues);
      const kindBonus = allowKinds.includes(kind) ? 1 : 0;
      return { doc, hits, kindBonus, score: hits * 2 + kindBonus + (doc.relevance ?? 0.3) };
    })
    .filter((x) => x.hits >= 1 || x.kindBonus > 0)
    .sort((a, b) => b.score - a.score);
  const refs: EvidenceRef[] = [];
  for (const item of scored) {
    if (refs.length >= limit) break;
    const quote = pickQuote(item.doc, cues);
    if (quote.length >= 8) refs.push({ code: item.doc.code, quote });
  }
  return { refs, docCount: scored.length };
}

function citeList(refs: EvidenceRef[]): string {
  const codes = Array.from(new Set(refs.map((r) => r.code)));
  return codes.length > 0 ? codes.join(', ') : 'none';
}

function makeDim(
  key: string,
  raw: number,
  evidence: EvidenceRef[],
  explain: string,
  confidence: Confidence,
): DimensionScore {
  const cfg = cfgOf(key)!;
  const score = clampScore(raw);
  return {
    key,
    name: cfg.name,
    weight: cfg.weight,
    description: cfg.description,
    score,
    raw_score: score,
    rationale: '',
    confidence,
    evidence,
    grounded: false,
    citations: [],
    unverified_count: 0,
    evidence_limited: false,
    cap_applied: false,
    band: dimensionBand(score),
  };
}

function finishDim(dim: DimensionScore, evidence: EvidenceRef[], explain: string): DimensionScore {
  const cfg = cfgOf(dim.key)!;
  const raw = dim.raw_score;
  const cited = evidence.length > 0;
  const rationale = cited
    ? `${cfg.name} scores ${raw}/100. Grounded in cited evidence (${citeList(evidence)}): ${explain}`
    : `${cfg.name} scores ${raw}/100 before caps. No external source in this hearing verified a claim for this dimension, so it is evidence-limited${raw > EVIDENCE_CAP ? ` and capped at ${EVIDENCE_CAP}` : ''}. ${explain}`;
  const confidence: Confidence = cited ? (evidence.length >= 2 ? 'medium' : 'low') : 'low';
  return { ...dim, rationale, confidence, evidence_limited: !cited };
}

export function scoreDimensionsRules(input: DimensionScoringInput): DimensionScore[] {
  const { caseInput: c, docs, exhibits } = input;
  const caseText = [c.title, c.one_liner, c.description, c.customer, c.business_model, c.price_point, c.stage, c.geography, c.founder_advantage, c.notes].join(' ');
  const lowerCase = caseText.toLowerCase();
  const modelCues = ['saas', 'software', 'subscription', 'api', 'marketplace', 'platform', 'self-serve', 'productized', 'licens', 'digital', 'automation', 'cloud', 'app'];
  const servicesCues = ['agency', 'consulting', 'services', 'done-for-you', 'freelanc', 'custom build', 'staffing'];
  const modelHit = cueScore(`${c.business_model} ${c.description} ${c.one_liner}`, modelCues) >= 1;
  const servicesHit = cueScore(`${c.business_model} ${c.description}`, servicesCues) >= 1;
  const priceNumeric = /\d/.test(c.price_point) || /\$|€|£/.test(c.price_point);

  const dims: DimensionScore[] = [];

  // 1. Pain Intensity
  {
    const painDocs = docs.filter((d) => onTopic(d) && classifyDoc(d) === 'pain_point');
    const { refs } = cueEvidence(docs, [...STRONG_PAIN_CUES, ...PAIN_CUES], 3, ['pain_point']);
    const communityCount = painDocs.filter((d) => ['hn', 'reddit', 'reddit_archive'].includes(d.source)).length;
    const casePain = cueScore(c.description, ['frustrat', 'manual', 'waste', 'expensive', 'broken', 'hard', 'difficult', 'struggle', 'problem']);
    let raw = 22 + Math.min(3, painDocs.length) * 11 + Math.min(2, communityCount) * 6 + Math.min(2, casePain) * 5;
    if (painDocs.length === 0) raw = 36 + Math.min(2, casePain) * 4;
    const explain =
      painDocs.length > 0
        ? `${painDocs.length} pain record(s) were retrieved (${communityCount} from founder communities). The score reflects how many independent sources voice friction and workarounds; it is not a quantified demand estimate.`
        : 'No community post or article retrieved by this hearing described the problem in the buyer’s own words.';
    dims.push(finishDim(makeDim('pain_intensity', Math.min(92, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // 2. Willingness to Pay
  {
    const pricingDocs = docs.filter(
      (d) =>
        onTopic(d) &&
        (classifyDoc(d) === 'pricing_signal' || /(?:\$|€|£)\s?\d|\bper (?:month|seat|user)\b|\bpricing\b/i.test(`${d.title} ${d.content}`)),
    );
    const { refs } = cueEvidence(pricingDocs.length > 0 ? pricingDocs : docs, [...PRICING_CUES, 'per month', 'per seat', 'pricing', 'plan'], 3);
    let raw = 18 + Math.min(3, pricingDocs.length) * 15 + (priceNumeric ? 8 : 0) + (modelHit ? 6 : 0);
    if (pricingDocs.length === 0) raw = 32 + (priceNumeric ? 4 : 0);
    const explain =
      pricingDocs.length > 0
        ? `${pricingDocs.length} source(s) publish pricing or cost information. That shows money moves in this category, but not yet that ${c.customer || 'the buyer'} will pay the proposed price.`
        : `No retrieved source exposed a comparable price point${c.price_point ? `; the filing proposes ${c.price_point} without external support` : ''}.`;
    dims.push(finishDim(makeDim('willingness_to_pay', Math.min(92, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // 3. Solution Gap
  {
    const compDocs = docs.filter((d) => onTopic(d) && classifyDoc(d) === 'competitor');
    const gapHits = cueScore(docs.filter(onTopic).map((d) => `${d.title} ${d.content}`).join(' '), GAP_CUES);
    const { refs } = cueEvidence(docs, COMPETITOR_CUES, 3, ['competitor']);
    let raw: number;
    if (compDocs.length === 0) raw = 34;
    else raw = 46 + Math.min(3, compDocs.length) * 6 + (gapHits >= 2 ? 9 : gapHits === 1 ? 4 : 0) - Math.max(0, compDocs.length - 5) * 5;
    const explain =
      compDocs.length > 0
        ? `${compDocs.length} existing alternative(s) were found, which proves the category exists but also means the wedge must be sharper than theirs. ${gapHits >= 1 ? 'Some sources mention gaps or workarounds that could be exploited.' : 'No source yet names a gap this offer uniquely fills.'}`
        : 'No public competitor or substitute was found. That is weaker than it looks: it may mean the category is unnamed, or that the buyer does not search for a solution.';
    dims.push(finishDim(makeDim('solution_gap', Math.min(88, Math.max(10, raw)), refs, explain, 'low'), refs, explain));
  }

  // 4. Founder–Market Fit (not evidence-capped)
  {
    const adv = cleanForQuote(c.founder_advantage);
    const specificity = ['years', 'built', 'founded', 'sold', 'led', 'former', 'ex-', 'customer', 'network', 'access', 'domain', 'expert', 'operator', 'engineer', 'worked', 'launched', 'scaled', 'exit', 'patent', 'phd', 'licensed', 'community', 'audience', 'newsletter', 'followers', 'operator'];
    const hits = cueScore(adv, specificity);
    let raw = 24 + Math.min(26, Math.floor(adv.length / 8)) + Math.min(18, hits * 6) + (/\d/.test(adv) ? 6 : 0) + ((c.links ?? []).length > 0 ? 4 : 0);
    if (adv.length < 20) raw = 28 + (hits > 0 ? 6 : 0);
    if (adv.toLowerCase() === 'none') raw = 12;
    const explain =
      adv.length < 20
        ? 'The filing gives no specific, hard-won advantage. Anyone could claim this idea, so the court cannot credit founder–market fit.'
        : `The founder’s own filing claims ${adv.length} characters of advantage with ${hits} specificity marker(s) (domain experience, distribution, access or proof). This is uncited self-report and is deliberately excluded from external-evidence caps.`;
    const dim = finishDim(makeDim('founder_market_fit', Math.min(90, Math.max(10, raw)), [], explain, 'low'), [], explain);
    dims.push({
      ...dim,
      rationale: `Founder–market fit scores ${dim.raw_score}/100 based on the filing alone (uncited). ${explain}`,
      evidence_limited: false,
    });
  }

  // 5. Urgency
  {
    const { refs, docCount } = cueEvidence(docs, URGENCY_CUES, 2);
    const caseHits = cueScore(caseText, URGENCY_CUES);
    const raw = 28 + Math.min(3, docCount) * 11 + (caseHits >= 1 ? 10 : 0) + (/\bpaying|revenue|launched|live\b/i.test(c.stage) ? 5 : 0);
    const explain =
      docCount > 0
        ? `${docCount} source(s) mention deadlines, penalties, compliance or active need. Urgency is evidenced when the buyer must act now rather than someday.`
        : 'Nothing retrieved shows a forcing function — no deadline, penalty or trigger event that makes the buyer act now.';
    dims.push(finishDim(makeDim('urgency', Math.min(88, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // 6. Frequency
  {
    const { refs, docCount } = cueEvidence(docs, FREQUENCY_CUES, 2);
    const caseHits = cueScore(caseText, FREQUENCY_CUES);
    const raw = 30 + Math.min(3, docCount) * 11 + (caseHits >= 1 ? 8 : 0) + (modelHit ? 4 : 0);
    const explain =
      docCount > 0
        ? `${docCount} source(s) point to recurring, repeated or time-based occurrences of the problem.`
        : 'No retrieved source establishes how often the problem occurs; frequency remains an assumption in the filing.';
    dims.push(finishDim(makeDim('frequency', Math.min(88, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // 7. Market Size
  {
    const { refs, docCount } = cueEvidence(docs, SIZE_CUES, 2);
    const allText = docs.filter(onTopic).map((d) => `${d.title} ${d.content}`).join(' ').toLowerCase();
    const billions = /\b\d[\d,.]*\s?(?:billion|bn)\b|\bbillion-dollar\b|\$\s?\d[\d,.]*\s?b\b/.test(allText);
    const millions = /\b\d[\d,.]*\s?(?:million|mn|m)\b|\bmillion-dollar\b/.test(allText);
    const raw = 26 + Math.min(2, docCount) * 11 + (billions ? 14 : millions ? 7 : 0) + (c.customer.trim().length >= 8 ? 6 : 0);
    const explain =
      docCount > 0
        ? `${docCount} source(s) contain market sizing or industry figures${billions ? ' including billion-scale figures' : millions ? ' including million-scale figures' : ''}. Treat top-down figures as context until tied to the named segment.`
        : 'No credible sizing evidence was retrieved. Market size is unverified.';
    dims.push(finishDim(makeDim('market_size', Math.min(90, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // 8. Defensibility
  {
    const { refs, docCount } = cueEvidence(docs, DEFENSIBILITY_CUES, 2);
    const caseHits = cueScore(caseText, DEFENSIBILITY_CUES);
    const raw = 26 + Math.min(2, docCount) * 10 + Math.min(2, caseHits) * 7;
    const explain =
      docCount > 0
        ? `${docCount} source(s) surface moat-relevant mechanics (proprietary data, integrations, licences, network or switching costs). ${caseHits > 0 ? 'The filing also claims a structural advantage.' : 'The filing itself does not name a structural moat.'}`
        : 'No retrieved source evidences a moat. As pitched, the idea looks copyable by anyone with the same idea and a weekend.';
    dims.push(finishDim(makeDim('defensibility', Math.min(86, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // 9. Market Growth
  {
    const { refs, docCount } = cueEvidence(docs, GROWTH_CUES, 2);
    const raw = 28 + Math.min(2, docCount) * 12 + (docCount > 0 ? 6 : 0);
    const explain =
      docCount > 0
        ? `${docCount} source(s) describe growth, funding, adoption or a structural tailwind in the category.`
        : 'Nothing retrieved evidences a category tailwind. Growth is assumed, not shown.';
    dims.push(finishDim(makeDim('market_growth', Math.min(88, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // 10. Scalability
  {
    const { refs, docCount } = cueEvidence(docs, SCALE_CUES, 2);
    const raw = 34 + (modelHit ? 18 : 0) - (servicesHit ? 10 : 0) + Math.min(2, docCount) * 8;
    const explain =
      docCount > 0
        ? `${docCount} source(s) show leverage mechanics (software, automation, self-serve or API distribution). ${modelHit ? 'The stated business model is leverage-friendly.' : 'The stated business model is not obviously leverage-friendly.'}${servicesHit ? ' Services-heavy language in the filing pulls the score down.' : ''}`
        : `The stated model${c.business_model ? ` (${c.business_model})` : ''} is not backed by evidence of scalable distribution or delivery.`;
    dims.push(finishDim(makeDim('scalability', Math.min(86, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // 11. Clarity of Target Customer
  {
    const customer = cleanForQuote(c.customer);
    const lower = customer.toLowerCase();
    const generic = !customer || /^(everyone|anyone|all|everybody|all businesses|all people|general|smb|smbs|businesses|people|users)$/.test(lower) || customer.length < 6;
    const indicators = ['founder', 'team', 'clinic', 'dental', 'law', 'agency', 'restaurant', 'freelanc', 'b2b', 'saas', 'smb', 'enterprise', 'manager', 'developer', 'nurse', 'landlord', 'recruiter', 'teacher', 'shop', 'e-commerce', 'ecommerce', 'shopify', 'sales', 'marketing', 'hr', 'accounting', 'logistics', 'contractor', 'dentist', 'salon', 'coach', 'consultant', 'startup', 'owner', 'operator', 'independent', 'nonprofit', 'student', 'creator', 'doctor', 'patient', 'farmer', 'driver'];
    const ind = cueScore(customer, indicators) > 0;
    const inputScore = generic ? 18 : 34 + (customer.length >= 25 ? 12 : customer.length >= 12 ? 6 : 0) + (ind ? 16 : 4);
    const customerTokens = tokenizeLower(customer).filter((t) => t.length > 3).slice(0, 4);
    const evidence = customerTokens.length > 0 ? cueEvidence(docs, customerTokens, 2) : { refs: [], docCount: 0 };
    const raw = inputScore + Math.min(2, evidence.refs.length) * 8;
    const explain = generic
      ? 'The filing does not name a specific buyer. When everyone is the customer, no one is.'
      : `${evidencedOrNot(evidence.refs.length)} The filing names “${truncateTitle(customer, 80)}”${ind ? ' with a recognisable role or segment' : ''}.`;
    dims.push(finishDim(makeDim('clarity_of_target_customer', Math.min(88, Math.max(8, raw)), evidence.refs, explain, 'low'), evidence.refs, explain));
  }

  // 12. Behavior Change Required (higher = less change)
  {
    const { refs, docCount } = cueEvidence(docs, BEHAVIOR_CUES, 2);
    const lowCues = cueScore(caseText, ['existing', 'workflow', 'spreadsheet', 'replace', 'add-on', 'plugin', 'already', 'integrat', 'excel', 'slack', 'quickbooks', 'shopify', 'chrome', 'budget line', 'same budget']);
    const highCues = cueScore(caseText, ['new habit', 'two-sided', 'hardware', 'social network', 'new category', 'change behavior', 'educate', 'marketplace']);
    const raw = 42 + Math.min(2, lowCues) * 9 - Math.min(2, highCues) * 10 + Math.min(2, docCount) * 7;
    const explain =
      docCount > 0
        ? `${docCount} source(s) reference existing workflows, tools or switching patterns. ${highCues > lowCues ? 'The filing hints at a behaviour change the buyer must make first.' : 'The offer can plausibly slot into an existing habit or budget line.'}`
        : 'No source shows the buyer already budgets time or money for this workflow, so adoption friction is unknown.';
    dims.push(finishDim(makeDim('behavior_change_required', Math.min(86, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // 13. Mandatory Nature
  {
    const { refs, docCount } = cueEvidence(docs, MANDATORY_CUES, 2);
    const caseHits = cueScore(caseText, MANDATORY_CUES);
    const raw = 24 + Math.min(2, docCount) * 12 + Math.min(2, caseHits) * 13;
    const explain =
      docCount > 0
        ? `${docCount} source(s) mention rules, compliance regimes, penalties or contractual obligations the buyer must satisfy.`
        : 'Nothing retrieved shows adoption is compulsory. For most buyers this is a discretionary purchase.';
    dims.push(finishDim(makeDim('mandatory_nature', Math.min(85, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // 14. Incumbent Indifference
  {
    const { refs, docCount } = cueEvidence(docs, INCUMBENT_CUES, 2);
    const nicheCues = cueScore(c.customer || '', ['smb', 'small', 'local', 'freelanc', 'solo', 'niche', 'independent', 'clinic', 'agency', 'restaurant', 'creator', 'student', 'nonprofit', 'startup', 'shop', 'dentist', 'contractor', 'solopreneur']);
    const enterpriseCompetitors = docs.filter((d) => onTopic(d) && classifyDoc(d) === 'competitor' && /\benterprise\b/i.test(`${d.title} ${d.content}`) && !/\bsmb\b|small business/i.test(`${d.title} ${d.content}`)).length;
    const raw = 32 + Math.min(2, docCount) * 11 + (nicheCues > 0 ? 10 : 0) + (enterpriseCompetitors > 0 ? 7 : 0);
    const explain =
      docCount > 0
        ? `${docCount} source(s) describe neglected segments or gaps incumbents leave open.${enterpriseCompetitors > 0 ? ` ${enterpriseCompetitors} competitor(s) appear enterprise-oriented, leaving room below them.` : ''}`
        : 'No source shows incumbents ignoring this segment. A large player could bundle the feature tomorrow.';
    dims.push(finishDim(makeDim('incumbent_indifference', Math.min(82, Math.max(8, raw)), refs, explain, 'low'), refs, explain));
  }

  // Ensure every configured dimension is present and ordering matches the rubric.
  const byKey = new Map(dims.map((d) => [d.key, d]));
  const ordered = DIMENSIONS.map((cfg) => byKey.get(cfg.key)).filter((d): d is DimensionScore => Boolean(d));
  void exhibits;
  void lowerCase;
  return ordered;
}

function evidencedOrNot(n: number): string {
  return n > 0
    ? `${n} cited source(s) use the same segment language, confirming the buyer is publicly identifiable.`
    : 'No retrieved source uses the same segment language, so the buyer definition is the founder’s alone.';
}

// ── Debate ───────────────────────────────────────────────────────────────────

function rawWeighted(dims: DimensionScore[]): number {
  const total = dims.reduce((s, d) => s + d.weight, 0) || 1;
  return Math.round((dims.reduce((s, d) => s + d.score * d.weight, 0) / total) * 10) / 10;
}

function byScore(dims: DimensionScore[], dir: 'asc' | 'desc'): DimensionScore[] {
  return [...dims].sort((a, b) => (dir === 'asc' ? a.score - b.score : b.score - a.score));
}

function clampQuote(text: string, max = 220): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).replace(/\s+\S*$/, '')}…`;
}

function makePoint(
  id: string,
  side: 'prosecution' | 'defense',
  claim: string,
  evidence: EvidenceRef[],
  weight: 'major' | 'minor',
): ArgumentPoint {
  return { id, side, claim, evidence, weight, grounded: false, citations: [], unverified_count: 0 };
}

function brief(thesis: string, points: ArgumentPoint[]): SideBrief {
  return { thesis, points };
}

export interface DebateInput {
  caseInput: CaseInput;
  dimensions: DimensionScore[];
  exhibits: Exhibit[];
}

export function openingStatementsRules(input: DebateInput): { prosecution: SideBrief; defense: SideBrief } {
  const dims = input.dimensions;
  const asc = byScore(dims, 'asc');
  const desc = byScore(dims, 'desc');
  const weighted = rawWeighted(dims);
  const riskEx = input.exhibits.find((e) => e.kind === 'risk_signal');
  const painEx = input.exhibits.find((e) => e.kind === 'pain_point');
  const demandEx = input.exhibits.find((e) => e.kind === 'demand_signal') ?? input.exhibits.find((e) => e.kind === 'competitor');
  const founded = dims.find((d) => d.key === 'founder_market_fit');
  const capCount = dims.filter((d) => d.evidence.length === 0).length;

  // Prosecution
  const prosPoints: ArgumentPoint[] = [];
  const addPros = (claim: string, refs: EvidenceRef[], weight: 'major' | 'minor') => {
    prosPoints.push(makePoint(`PO-P${prosPoints.length + 1}`, 'prosecution', claim, refs, weight));
  };
  const weakWithEvidence = asc.filter((d) => d.evidence.length > 0);
  const weakNoEvidence = asc.filter((d) => d.evidence.length === 0 && dimensionConfig(d.key)?.evidenceCap);
  const w1 = weakWithEvidence[0] ?? asc[0]!;
  if (w1.evidence.length > 0) {
    addPros(
      `${w1.name} is the weakest evidenced dimension at ${w1.score}/100. The cited sources show the foundation is thin: ${clampQuote(w1.rationale.replace(/^[^:]+:\s*/, ''))}`,
      w1.evidence.slice(0, 2),
      'major',
    );
  } else {
    addPros(`${w1.name} has no verified external support in this hearing (${w1.score}/100).`, [], 'major');
  }
  if (riskEx && riskEx.evidence.length > 0) {
    addPros(`A public risk signal goes unanswered in the pitch: ${riskEx.title}.`, riskEx.evidence.slice(0, 1), 'major');
  }
  if (weakNoEvidence.length > 0) {
    const w = weakNoEvidence[0]!;
    addPros(
      `${w.name} rests on the founder's assertion, not evidence. With no cited source it cannot exceed ${EVIDENCE_CAP}/100, and the court scores it ${w.score}/100.`,
      [],
      'major',
    );
  }
  const w2 = weakWithEvidence[1] ?? desc[desc.length - 1]!;
  if (w2 && w2.key !== w1.key) {
    if (w2.evidence.length > 0) {
      addPros(`${w2.name} is also weak at ${w2.score}/100, even before applying the evidence cap.`, w2.evidence.slice(0, 1), 'minor');
    } else {
      addPros(`${w2.name} (${w2.score}/100) remains an unproven assumption in the filing.`, [], 'minor');
    }
  }
  if (prosPoints.length === 0) {
    addPros(`The weighted score of ${weighted}/100 leaves no margin for error.`, [], 'major');
  }
  const prosThesis = `The evidence does not yet carry this idea. The weighted score is ${weighted}/100, ${capCount} of 14 dimensions have no verified external citation, and the weakest link is ${w1.name} at ${w1.score}/100.`;

  // Defense
  const defPoints: ArgumentPoint[] = [];
  const addDef = (claim: string, refs: EvidenceRef[], weight: 'major' | 'minor') => {
    defPoints.push(makePoint(`PO-D${defPoints.length + 1}`, 'defense', claim, refs, weight));
  };
  const strongWithEvidence = desc.filter((d) => d.evidence.length > 0);
  const s1 = strongWithEvidence[0] ?? desc[0]!;
  if (s1.evidence.length > 0) {
    addDef(
      `${s1.name} is a real strength at ${s1.score}/100, backed by ${s1.evidence.length} cited source(s). ${clampQuote(s1.rationale.replace(/^[^:]+:\s*/, ''))}`,
      s1.evidence.slice(0, 2),
      'major',
    );
  }
  const s2 = strongWithEvidence[1] ?? strongWithEvidence[0];
  if (s2 && s2.key !== s1.key && s2.evidence.length > 0) {
    addDef(`${s2.name} adds grounded support at ${s2.score}/100.`, s2.evidence.slice(0, 2), 'major');
  }
  if (painEx && painEx.evidence.length > 0) {
    addDef(`Buyers already describe the friction in public: ${painEx.title}.`, painEx.evidence.slice(0, 1), 'minor');
  }
  if (demandEx && demandEx.evidence.length > 0 && demandEx.id !== painEx?.id) {
    addDef(`There is visible activity to build on: ${demandEx.title}.`, demandEx.evidence.slice(0, 1), 'minor');
  }
  if (founded) {
    addDef(
      `Founder–market fit scores ${founded.raw_score}/100 on the filing. The court should weight what the founder already knows and can access before dismissing the idea.`,
      [],
      'minor',
    );
  }
  const defThesis = `The idea deserves a focused test, not dismissal. ${strongWithEvidence.length} dimensions carry cited support, led by ${s1.name} at ${s1.score}/100, and the hearing produced ${input.exhibits.length} exhibits the court can interrogate.`;

  if (defPoints.length === 0) {
    addDef('No dimension is backed by external evidence yet; the filing alone is not enough to convict.', [], 'major');
  }

  return { prosecution: brief(prosThesis, prosPoints), defense: brief(defThesis, defPoints) };
}

export interface RebuttalInput extends DebateInput {
  round: number;
}

export function rebuttalRoundRules(input: RebuttalInput): DebateRound {
  const r = input.round;
  const dims = input.dimensions;
  const asc = byScore(dims, 'asc');
  const desc = byScore(dims, 'desc');
  const evidDesc = desc.filter((d) => d.evidence.length > 0);
  const evidAsc = asc.filter((d) => d.evidence.length > 0);
  const riskEx = input.exhibits.filter((e) => e.kind === 'risk_signal');
  const painEx = input.exhibits.filter((e) => e.kind === 'pain_point');

  const s1 = evidDesc[(r - 1) % Math.max(1, evidDesc.length)] ?? desc[(r - 1) % desc.length]!;
  const w1 = evidAsc[(r - 1) % Math.max(1, evidAsc.length)] ?? asc[(r - 1) % asc.length]!;
  const w2 = asc[((r - 1) * 2 + 1) % asc.length]!;

  const prosPoints: ArgumentPoint[] = [];
  prosPoints.push(
    makePoint(
      `PO-PR${r}-1`,
      'prosecution',
      `The defense leans on ${s1.name}, but that strength does not answer ${w1.name} (${w1.score}/100). ${w1.evidence.length > 0 ? clampQuote(w1.rationale.replace(/^[^:]+:\s*/, '')) : 'No verified source supports it.'}`,
      w1.evidence.slice(0, 2),
      'major',
    ),
  );
  const risk = riskEx[(r - 1) % Math.max(1, riskEx.length)];
  if (risk && risk.evidence.length > 0) {
    prosPoints.push(
      makePoint(
        `PO-PR${r}-2`,
        'prosecution',
        `Round ${r}: the risk in "${risk.title}" still has no answer in the filing.`,
        risk.evidence.slice(0, 1),
        'minor',
      ),
    );
  } else if (w2 && w2.key !== w1.key) {
    prosPoints.push(
      makePoint(
        `PO-PR${r}-2`,
        'prosecution',
        `Round ${r}: ${w2.name} at ${w2.score}/100 cannot carry the burden of proof${w2.evidence.length === 0 ? ' — it cites no external source' : ''}.`,
        w2.evidence.slice(0, 2),
        'minor',
      ),
    );
  }
  const prosThesis = `Round ${r}: the defense mistakes activity for demand. ${w1.name} remains the unresolved weakness.`;

  const defPoints: ArgumentPoint[] = [];
  defPoints.push(
    makePoint(
      `PO-DR${r}-1`,
      'defense',
      `The prosecution underweights ${s1.name} (${s1.score}/100)${s1.evidence.length > 0 ? ', which is grounded in cited evidence.' : ', although the filing has no verified citation for it.'} ${s1.evidence.length > 0 ? clampQuote(s1.rationale.replace(/^[^:]+:\s*/, '')) : ''}`,
      s1.evidence.slice(0, 2),
      'major',
    ),
  );
  const pain = painEx[(r - 1) % Math.max(1, painEx.length)];
  if (pain && pain.evidence.length > 0) {
    defPoints.push(
      makePoint(
        `PO-DR${r}-2`,
        'defense',
        `Round ${r}: the prosecution treats missing citations as missing demand, yet the record shows ${clampQuote(pain.title.toLowerCase())}.`,
        pain.evidence.slice(0, 1),
        'minor',
      ),
    );
  } else if (evidDesc.length > 0) {
    const alt = evidDesc[(r + 1) % evidDesc.length]!;
    defPoints.push(
      makePoint(
        `PO-DR${r}-2`,
        'defense',
        `Round ${r}: ${alt.name} (${alt.score}/100) still gives the founder a credible starting point.`,
        alt.evidence.slice(0, 1),
        'minor',
      ),
    );
  }
  const defThesis = `Round ${r}: the record supports a narrower, disciplined test rather than a kill.`;

  return {
    round: r,
    prosecution: brief(prosThesis, prosPoints),
    defense: brief(defThesis, defPoints),
  };
}

export function emptyDebate(): DebateTranscript {
  return {
    opening: {
      prosecution: { thesis: '', points: [] },
      defense: { thesis: '', points: [] },
    },
    rounds: [],
  };
}

// ── Ruling ───────────────────────────────────────────────────────────────────

const KILL_ASSUMPTIONS: Record<string, { assumption: (buyer: string) => string; test: (buyer: string) => string; condition: string }> = {
  pain_intensity: {
    assumption: (b) => `${b} feel this problem acutely enough to change how they work.`,
    test: (b) => `Run 5 problem interviews with ${b}; ask for a recent, specific instance and what they spent to solve it.`,
    condition: 'Five cited buyer accounts describe the problem in their own words before the pitch is shown.',
  },
  willingness_to_pay: {
    assumption: (b) => `${b} will pay the proposed price rather than keep their current workaround.`,
    test: (b) => `Offer a paid pilot to 10 ${b}; measure how many pay a deposit or sign a paid order.`,
    condition: 'At least 3 cited price points or 2 paid commitments show the buyer already spends at this level.',
  },
  solution_gap: {
    assumption: () => 'The named incumbents leave a gap this offer fills better than a cheaper alternative.',
    test: () => 'Demo against the two closest alternatives found in the evidence and ask 5 buyers which they would switch from, and why.',
    condition: 'Buyers name a concrete shortcoming of the cited alternatives that this offer fixes.',
  },
  founder_market_fit: {
    assumption: (b) => `The founder has specific access, insight or distribution to reach ${b} faster than a competitor.`,
    test: (b) => `List 20 ${b} the founder can reach this week without paid ads; contact 10.`,
    condition: 'The filing names concrete domain experience, distribution or proprietary access.',
  },
  urgency: {
    assumption: (b) => `${b} must solve this now, not next year.`,
    test: (b) => `Ask 5 ${b} what deadline, penalty or event forces them to act this quarter.`,
    condition: 'A cited deadline, penalty or trigger event makes action this quarter unavoidable.',
  },
  frequency: {
    assumption: (b) => `${b} hit this problem often enough to keep paying for a fix.`,
    test: (b) => `Ask 5 ${b} to count how many times the problem occurred in the last 14 days.`,
    condition: 'Cited sources show the problem recurring at least monthly.',
  },
  market_size: {
    assumption: (b) => `There are enough ${b} to reach a venture-scale outcome.`,
    test: () => 'Build a bottom-up estimate of the named segment (accounts × realistic price) and replace any top-down figure.',
    condition: 'A bottom-up segment estimate supports the plan, tied to a cited count of buyers.',
  },
  defensibility: {
    assumption: () => 'The first mover can build a moat (data, workflow lock-in, network or licence) before incumbents respond.',
    test: () => 'Name the one asset that compounds with usage and test whether users would lose something by switching.',
    condition: 'Cited evidence or a concrete plan shows a compounding asset or switching cost.',
  },
  market_growth: {
    assumption: () => 'The category is expanding rather than flat or shrinking.',
    test: () => 'Find two independent cited data points on category growth and compare them with the broader market.',
    condition: 'At least two cited sources show category demand or funding expanding.',
  },
  scalability: {
    assumption: () => 'Revenue can grow without adding headcount or bespoke services in proportion.',
    test: () => 'Map the delivery process for 10 customers and identify which steps still need a human.',
    condition: 'A cited or designed self-serve, software or API delivery path replaces manual work.',
  },
  clarity_of_target_customer: {
    assumption: () => 'A narrow, reachable buyer segment is clearly defined.',
    test: (b) => `Rewrite the buyer definition until ${b} can be found in a public directory, community or database.`,
    condition: 'The filing names a segment whose language appears in at least two cited sources.',
  },
  behavior_change_required: {
    assumption: (b) => `${b} can adopt this without changing their existing workflow or budget line.`,
    test: (b) => `Walk 3 ${b} through the first-run experience without helping them; record where they hesitate.`,
    condition: 'Cited evidence shows the offer fits an existing workflow or tool the buyer already uses.',
  },
  mandatory_nature: {
    assumption: () => 'Something forces the buyer to purchase rather than treating this as optional.',
    test: () => 'Identify the specific rule, contract or deadline that forces action and confirm it applies to the named buyer.',
    condition: 'A cited regulation, standard or contract makes the purchase compulsory.',
  },
  incumbent_indifference: {
    assumption: () => 'Incumbents are structurally motivated to ignore this segment.',
    test: () => 'Check whether the two closest incumbents target this segment and contact 5 buyers to confirm they feel ignored.',
    condition: 'Cited evidence shows incumbents neglecting the segment and buyers noticing.',
  },
};

const PIVOT_TYPES: Record<string, { type: string; description: (b: string) => string }> = {
  pain_intensity: { type: 'Narrow the buyer', description: (b) => `Pick the sub-segment of ${b} with the most visible workaround or spend and re-run for that group only.` },
  willingness_to_pay: { type: 'Change the buyer or budget line', description: (b) => `Sell to the budget holder who already pays for this outcome, or move from ${b} to a buyer with an existing line item.` },
  solution_gap: { type: 'Sharpen the wedge', description: () => 'Pick one job an incumbent does badly — the gap named in the evidence — and drop every feature outside it.' },
  founder_market_fit: { type: 'Change the wedge to fit the founder', description: () => 'Rebuild the offer around the founder’s proven access, insight or distribution rather than the idea left over.' },
  urgency: { type: 'Attach to a trigger event', description: () => 'Reposition around a deadline, compliance date or trigger that makes waiting costly.' },
  frequency: { type: 'Move up the value chain', description: () => 'If the problem is rare, own the larger episodic outcome around it rather than just the task.' },
  market_size: { type: 'Start in a reachable beachhead', description: () => 'Name a small, reachable segment and win it before claiming the larger market.' },
  defensibility: { type: 'Change the moat', description: () => 'Add a compounding asset — proprietary data, workflow lock-in, community or licence — to the model.' },
  behavior_change_required: { type: 'Reduce behaviour change', description: () => 'Deliver the outcome inside a tool the buyer already uses instead of asking for a new habit.' },
  mandatory_nature: { type: 'Attach to compliance', description: () => 'Reframe the offer as evidence or protection the buyer must produce for a regulator, auditor or enterprise customer.' },
  incumbent_indifference: { type: 'Go where incumbents will not', description: () => 'Pick a niche too small or too different for incumbents to prioritize, then expand from that base.' },
};

export interface JudgeRuleInput {
  caseInput: CaseInput;
  intake: Intake;
  dimensions: DimensionScore[];
  exhibits: Exhibit[];
  scoring: { finalScore: number; rawScore: number; verdict: Verdict; confidence: Confidence; capCount: number; groundingRate: number };
}

export function judgeRules(input: JudgeRuleInput): JudgeRuling {
  const { caseInput: c, dimensions: dims, exhibits, scoring } = input;
  const buyer = cleanForQuote(c.customer) || 'the target buyer';
  const desc = byScore(dims, 'desc');
  const asc = byScore(dims, 'asc');
  const evidenceCapDims = asc.filter((d) => dimensionConfig(d.key)?.evidenceCap && d.evidence.length === 0);
  const killDim = evidenceCapDims[0] ?? asc[0]!;
  const secondWeak = asc.find((d) => d.key !== killDim.key) ?? asc[0]!;
  const top = desc[0]!;
  const second = desc.find((d) => d.key !== top.key) ?? top;
  const riskEx = exhibits.find((e) => e.kind === 'risk_signal');
  const ka = KILL_ASSUMPTIONS[killDim.key] ?? KILL_ASSUMPTIONS.pain_intensity!;
  const verdict = scoring.verdict;

  const headline =
    verdict === 'BUILD'
      ? `Build — but prove ${killDim.name.toLowerCase()} before you over-invest.`
      : verdict === 'PIVOT'
        ? `Pivot — fix ${killDim.name.toLowerCase()} before building the rest.`
        : `Kill this version — ${killDim.name.toLowerCase()} does not hold up.`;

  const reasoning =
    `${c.title} scores ${scoring.finalScore}/100 after evidence caps (${scoring.rawScore}/100 raw), placing it in the ${verdict} band. ` +
    `${desc.length > 0 ? `${top.name} (${top.score}/100) is the strongest dimension; ${killDim.name} (${killDim.score}/100) is the weakest. ` : ''}` +
    (scoring.capCount > 0
      ? `${scoring.capCount} dimension(s) hit the ${EVIDENCE_CAP}-point evidence cap because they carried no verified external citation. `
      : 'Every evidence-dependent dimension carried at least one verified citation. ') +
    `${Math.round(scoring.groundingRate * 100)}% of generated claims were fully grounded in retrieved documents. ` +
    (verdict === 'BUILD'
      ? 'The record supports a focused build or paid pilot, with the kill assumption tested first.'
      : verdict === 'PIVOT'
        ? 'The filing contains a kernel worth testing, but the current form leaves too much of the case unproven.'
        : 'The burden of proof was not met; the filing rests mainly on assertions the evidence does not support.');

  const reasons: JudgeReason[] = [];
  const pushReason = (title: string, detail: string, evidence: EvidenceRef[]) => {
    reasons.push({ title, detail, evidence, grounded: false, citations: [], unverified_count: 0 });
  };
  if (top.evidence.length > 0) {
    pushReason(
      `Strength: ${top.name} (${top.score}/100)`,
      clampQuote(top.rationale, 380),
      top.evidence.slice(0, 2),
    );
  }
  if (second.key !== top.key && second.evidence.length > 0) {
    pushReason(
      `Strength: ${second.name} (${second.score}/100)`,
      clampQuote(second.rationale, 380),
      second.evidence.slice(0, 2),
    );
  }
  if (killDim.evidence.length > 0) {
    pushReason(
      `Decisive weakness: ${killDim.name} (${killDim.score}/100)`,
      clampQuote(killDim.rationale, 380),
      killDim.evidence.slice(0, 2),
    );
  } else {
    pushReason(
      `Decisive weakness: ${killDim.name} is uncited`,
      `No retrieved source verifies ${killDim.name.toLowerCase()}; the dimension is limited to ${killDim.score}/100 (cap ${EVIDENCE_CAP} for uncited evidence). The filing's claim remains an assumption.`,
      [],
    );
  }
  if (riskEx && riskEx.evidence.length > 0) {
    pushReason(`Risk on the record: ${riskEx.title}`, riskEx.detail, riskEx.evidence.slice(0, 1));
  } else if (secondWeak.key !== killDim.key) {
    if (secondWeak.evidence.length > 0) {
      pushReason(
        `Secondary concern: ${secondWeak.name} (${secondWeak.score}/100)`,
        clampQuote(secondWeak.rationale, 320),
        secondWeak.evidence.slice(0, 1),
      );
    } else {
      pushReason(
        `Secondary concern: ${secondWeak.name} is uncited`,
        `Like ${killDim.name.toLowerCase()}, ${secondWeak.name.toLowerCase()} lacks a verified external source and cannot exceed ${EVIDENCE_CAP}/100 on the evidence before the court.`,
        [],
      );
    }
  }

  const why = `${killDim.name} is the lowest-leverage point in the case at ${killDim.score}/100${killDim.cap_applied || killDim.evidence.length === 0 ? ' and carries no verified external citation' : ''}. If this assumption fails, the verdict falls a band.`;
  const kill_assumption = {
    assumption: ka.assumption(buyer),
    why,
    test: ka.test(buyer),
  };

  const change_conditions = [
    ka.condition,
    ...(secondWeak && secondWeak.key !== killDim.key
      ? [(KILL_ASSUMPTIONS[secondWeak.key] ?? KILL_ASSUMPTIONS.pain_intensity!).condition]
      : []),
    'Re-run the hearing with the new evidence; the weighted score must reach the next verdict band with at least 15 cited sources.',
  ].slice(0, 4);

  const action_plan: JudgeRuling['action_plan'] =
    verdict === 'KILL'
      ? [
          { day: 'Days 1–3', action: 'Stop building this version. Write down the pivot option you would actually pursue and who it serves.', success_metric: 'A one-page pivot brief naming the new buyer and wedge.' },
          { day: 'Days 4–7', action: kill_assumption.test, success_metric: 'Five documented conversations or a clear failure signal.' },
          { day: 'Days 8–11', action: 'Collect the two most important missing citations: a comparable price point and a public pain signal for the new wedge.', success_metric: 'Two citable sources with URLs saved.' },
          { day: 'Days 12–14', action: 'Re-run Auditova on the pivoted idea and compare the scorecard dimension by dimension.', success_metric: 'A new report with a higher evidence-grounded score, or a clean decision to stop.' },
        ]
      : verdict === 'PIVOT'
        ? [
            { day: 'Days 1–3', action: kill_assumption.test, success_metric: 'Evidence that confirms or kills the headline assumption.' },
            { day: 'Days 4–7', action: `Pivot the weakest variable: ${(PIVOT_TYPES[killDim.key] ?? PIVOT_TYPES.pain_intensity!).description(buyer)}`, success_metric: 'A one-sentence revised wedge a buyer repeats back correctly.' },
            { day: 'Days 8–11', action: 'Run a concierge test with 5 buyers and ask for money or a signed pilot — not compliments.', success_metric: 'At least 1 paid commitment or 3 explicit buying triggers.' },
            { day: 'Days 12–14', action: 'Update the filing with what you learned and re-run the hearing.', success_metric: 'New score clears the BUILD band (68+) on grounded evidence.' },
          ]
        : [
            { day: 'Days 1–3', action: kill_assumption.test, success_metric: 'Confirmation of the headline assumption before any further spend.' },
            { day: 'Days 4–7', action: `Close the weakest evidence gap: ${secondWeak.name.toLowerCase()}. Gather and file two independent citations.`, success_metric: 'Two citable sources attached to the case file.' },
            { day: 'Days 8–11', action: `Recruit 3 design partners from ${buyer} for a paid pilot.`, success_metric: '3 signed pilot agreements or pre-orders.' },
            { day: 'Days 12–14', action: 'Re-run Auditova with pilot results and update the kill assumption.', success_metric: 'Score holds above 68 with a higher grounding rate.' },
          ];

  const pivotKeys = Array.from(new Set([killDim.key, secondWeak.key, ...asc.filter((d) => d.evidence.length === 0).slice(0, 2).map((d) => d.key)]))
    .filter((k) => PIVOT_TYPES[k])
    .slice(0, verdict === 'KILL' ? 3 : verdict === 'PIVOT' ? 2 : 1);
  const pivots = pivotKeys.map((key) => {
    const p = PIVOT_TYPES[key]!;
    return { type: p.type, description: p.description(buyer) };
  });

  return {
    verdict,
    headline,
    reasoning,
    reasons,
    kill_assumption,
    change_conditions,
    action_plan,
    pivots,
    confidence: scoring.confidence,
    claims_verified: false,
  };
}

/** Short executive summary built from the ruling and scorecard (no new factual claims). */
export function executiveSummaryRules(input: {
  caseInput: CaseInput;
  verdict: Verdict;
  finalScore: number;
  rawScore: number;
  confidence: Confidence;
  dimensions: DimensionScore[];
  groundingRate: number;
  capCount: number;
  evidenceCount: number;
  engineLabel: string;
}): string {
  const sorted = [...input.dimensions].sort((a, b) => b.score - a.score);
  const top = sorted[0];
  const bottom = sorted[sorted.length - 1];
  const verdictLine =
    input.verdict === 'BUILD'
      ? 'clears the BUILD threshold'
      : input.verdict === 'PIVOT'
        ? 'falls in the PIVOT band'
        : 'falls in the KILL band';
  return (
    `Auditova scored “${input.caseInput.title}” at ${input.finalScore}/100 (${input.rawScore}/100 before evidence caps), which ${verdictLine} of 68 / 45. ` +
    (top && bottom
      ? `The strongest dimension is ${top.name} (${top.score}/100); the weakest is ${bottom.name} (${bottom.score}/100). `
      : '') +
    `The court examined ${input.evidenceCount} retrieved source(s); ${input.capCount} dimension(s) were capped at ${EVIDENCE_CAP} for lacking verified citations, and ${Math.round(input.groundingRate * 100)}% of claims are fully grounded. ` +
    `Confidence: ${input.confidence}. Engine: ${input.engineLabel}.`
  );
}
