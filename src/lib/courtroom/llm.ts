// Optional LLM-backed courtroom stages. Every function returns null on any
// failure (no provider, budget exhausted, invalid JSON, schema mismatch) so the
// caller can fall back to the deterministic rules engine per stage. All quotes
// returned here are STILL verified by the citation-faithfulness guard against
// the retrieved documents — the model is never trusted on its own.

import { z } from 'zod';
import { clampScore, dimensionBand, dimensionConfig, DIMENSIONS } from './scoring';
import type {
  ArgumentPoint,
  CaseInput,
  DebateRound,
  DebateTranscript,
  DimensionScore,
  EvidenceRef,
  Exhibit,
  ExhibitKind,
  Intake,
  JudgeRuling,
  RunBudget,
  RunUsage,
  SideBrief,
  Verdict,
} from '@/lib/types';
import { llmJson, type LlmConfig } from '@/lib/ai/provider';
import type { RuleDoc } from './rules';

export interface LlmRunCtx {
  cfg: LlmConfig;
  budget: RunBudget;
  usage: RunUsage;
}

const SYSTEM_COURT =
  'You are the deliberation engine of Auditova, an evidence courtroom for startup ideas. ' +
  'You are rigorous, skeptical and fair. You may ONLY rely on the case filing and the numbered evidence documents provided. ' +
  'Every external claim must cite at least one evidence code with a short VERBATIM quote copied exactly from that document. ' +
  'Never invent statistics, customers, prices or sources. If the evidence is thin, say so and score accordingly. ' +
  'Scores for dimensions without cited evidence must not exceed 30. Return JSON only.';

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1)}…`;
}

async function callStage(
  ctx: LlmRunCtx,
  system: string,
  user: string,
  maxTokens: number,
  maxChars: number,
): Promise<unknown | null> {
  if (ctx.usage.llm_calls >= ctx.budget.maxLlmCalls) return null;
  ctx.usage.llm_calls += 1;
  const allowed = Math.min(ctx.budget.maxInputCharsPerCall || 24000, maxChars);
  try {
    const res = await llmJson({
      system,
      user: user.slice(0, allowed),
      maxTokens,
      temperature: 0.2,
      config: ctx.cfg,
    });
    if (!res) return null;
    ctx.usage.input_tokens = (ctx.usage.input_tokens ?? 0) + res.usage.input_tokens;
    ctx.usage.output_tokens = (ctx.usage.output_tokens ?? 0) + res.usage.output_tokens;
    return res.data;
  } catch (err) {
    ctx.usage.llm_errors = (ctx.usage.llm_errors ?? 0) + 1;
    console.warn('[llm] stage failed, falling back to rules:', err instanceof Error ? err.message : err);
    return null;
  }
}

export function evidenceDigest(docs: RuleDoc[], maxChars: number): string {
  const lines: string[] = [];
  let used = 0;
  for (const doc of docs) {
    const header = `[${doc.code}] ${doc.source_label} | ${clip(doc.title, 110)} | ${doc.url}`;
    const remainingDocs = Math.max(1, docs.length - lines.length);
    const budgetLeft = Math.max(0, maxChars - used);
    const perDoc = Math.max(160, Math.min(700, Math.floor(budgetLeft / remainingDocs) - header.length - 8));
    if (perDoc < 80) break;
    const body = clip(doc.content, perDoc);
    const entry = `${header}\n${body}`;
    if (used + entry.length > maxChars) break;
    lines.push(entry);
    used += entry.length + 2;
  }
  return lines.join('\n\n');
}

function caseBlock(c: CaseInput): string {
  return [
    `TITLE: ${c.title}`,
    `ONE-LINER: ${c.one_liner}`,
    `CUSTOMER: ${c.customer || '(not stated)'}`,
    `DESCRIPTION: ${clip(c.description, 1800)}`,
    `BUSINESS MODEL: ${c.business_model || '(not stated)'}`,
    `PRICE POINT: ${c.price_point || '(not stated)'}`,
    `STAGE: ${c.stage || '(not stated)'}`,
    `GEOGRAPHY: ${c.geography || '(not stated)'}`,
    `FOUNDER ADVANTAGE: ${c.founder_advantage || '(not stated)'}`,
    `NOTES: ${clip(c.notes, 900)}`,
    `LINKS: ${(c.links ?? []).join(', ') || '(none)'}`,
  ].join('\n');
}

const refSchema = z.object({ code: z.string().min(1), quote: z.string().min(8).max(400) });
type RawRef = z.infer<typeof refSchema>;

function sanitizeRefs(refs: RawRef[] | undefined, docsByCode: Map<string, RuleDoc>): EvidenceRef[] {
  const out: EvidenceRef[] = [];
  const seen = new Set<string>();
  for (const r of refs ?? []) {
    const code = r.code.trim().toUpperCase();
    if (!docsByCode.has(code)) continue;
    const quote = r.quote.replace(/\s+/g, ' ').trim();
    if (quote.length < 8) continue;
    const key = `${code}|${quote}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ code, quote: quote.slice(0, 400) });
    if (out.length >= 3) break;
  }
  return out;
}

// ── Intake ───────────────────────────────────────────────────────────────────

const intakeSchema = z.object({
  problem: z.string().min(10),
  customer: z.string().min(2),
  offer: z.string().min(5),
  wedge: z.string().min(5),
  business_model: z.string(),
  price_point: z.string(),
  hypotheses: z.array(z.string()).default([]),
  riskiest_assumption: z.string().min(5),
});

export async function llmIntake(ctx: LlmRunCtx, c: CaseInput): Promise<Intake | null> {
  const data = await callStage(
    ctx,
    SYSTEM_COURT,
    `Extract a structured intake from this startup filing. Do not evaluate yet. JSON shape: {"problem","customer","offer","wedge","business_model","price_point","hypotheses":[3 strings],"riskiest_assumption"}.\n\n${caseBlock(c)}`,
    900,
    6000,
  );
  const parsed = intakeSchema.safeParse(data);
  if (!parsed.success) return null;
  return {
    ...parsed.data,
    hypotheses: parsed.data.hypotheses.slice(0, 5),
  };
}

// ── Exhibits ─────────────────────────────────────────────────────────────────

const EXHIBIT_KINDS = ['pain_point', 'demand_signal', 'pricing_signal', 'competitor', 'market_signal', 'risk_signal'] as const;

const exhibitsSchema = z.object({
  exhibits: z
    .array(
      z.object({
        kind: z.enum(EXHIBIT_KINDS),
        title: z.string().min(6).max(160),
        detail: z.string().min(15).max(600),
        strength: z.enum(['strong', 'moderate', 'weak']).catch('moderate'),
        evidence: z.array(refSchema).min(1),
      }),
    )
    .min(1)
    .max(16),
});

export async function llmMineExhibits(
  ctx: LlmRunCtx,
  c: CaseInput,
  docs: RuleDoc[],
  maxExhibits: number,
): Promise<Exhibit[] | null> {
  const digest = evidenceDigest(docs, ctx.budget.maxInputCharsPerCall - 2600);
  const data = await callStage(
    ctx,
    SYSTEM_COURT,
    `Select the most probative exhibits from the evidence dossier for this startup filing. Classify each as one of ${EXHIBIT_KINDS.join(', ')}. ` +
      `Each exhibit needs 1-2 citations: evidence code plus a verbatim quote of 10-40 words copied from that document. ` +
      `Prefer diverse sources. Do not invent. JSON: {"exhibits":[{"kind","title","detail","strength","evidence":[{"code","quote"}]}]}.\n\n` +
      `${caseBlock(c)}\n\nEVIDENCE DOSSIER:\n${digest}`,
    3200,
    ctx.budget.maxInputCharsPerCall,
  );
  const parsed = exhibitsSchema.safeParse(data);
  if (!parsed.success) return null;
  const byCode = new Map(docs.map((d) => [d.code.toUpperCase(), d]));
  const out: Exhibit[] = [];
  for (const raw of parsed.data.exhibits) {
    const evidence = sanitizeRefs(raw.evidence, byCode);
    if (evidence.length === 0) continue;
    const firstDoc = byCode.get(evidence[0]!.code);
    out.push({
      id: `EX-${String(out.length + 1).padStart(2, '0')}`,
      kind: raw.kind as ExhibitKind,
      title: clip(raw.title, 150),
      detail: clip(raw.detail, 500),
      strength: raw.strength,
      evidence,
      grounded: false,
      citations: [],
      unverified_count: 0,
      primary_url: firstDoc?.url,
      platform: firstDoc?.source_label,
    });
    if (out.length >= maxExhibits) break;
  }
  return out.length > 0 ? out : null;
}

// ── Dimensions ───────────────────────────────────────────────────────────────

const dimensionsSchema = z.object({
  dimensions: z
    .array(
      z.object({
        key: z.string(),
        score: z.number().min(0).max(100),
        rationale: z.string().min(20).max(700),
        evidence: z.array(refSchema).default([]),
        confidence: z.enum(['high', 'medium', 'low']).catch('low'),
      }),
    )
    .min(1),
});

export async function llmScoreDimensions(
  ctx: LlmRunCtx,
  c: CaseInput,
  intake: Intake,
  docs: RuleDoc[],
  fallback: DimensionScore[],
): Promise<DimensionScore[] | null> {
  const digest = evidenceDigest(docs, ctx.budget.maxInputCharsPerCall - 4200);
  const rubric = DIMENSIONS.map((d) => `- ${d.key} (weight ${d.weight}): ${d.name} — ${d.description} ${d.highMeans ? `High = ${d.highMeans} Low = ${d.lowMeans}` : ''}${d.evidenceCap ? '' : ' (NOT evidence-capped: judged from the filing)'}`).join('\n');
  const data = await callStage(
    ctx,
    SYSTEM_COURT,
    `Score the startup on the 14-dimension rubric below. Every dimension except founder_market_fit needs at least one citation from the dossier. ` +
      `A dimension with NO verified citation may score at most 30. Anchors: 0-34 weak/absent, 35-54 thin, 55-74 adequate, 75-100 strong. ` +
      `rationale: 1-3 sentences explaining the score and naming the cited codes. evidence: 1-3 items {code, quote(verbatim 10-40 words)}; empty array if uncited. ` +
      `Return all 14 keys. JSON: {"dimensions":[{"key","score","rationale","evidence":[{"code","quote"}],"confidence"}]}.\n\n` +
      `CASE:\n${caseBlock(c)}\n\nINTAKE: ${JSON.stringify(intake)}\n\nRUBRIC:\n${rubric}\n\nEVIDENCE DOSSIER:\n${digest}`,
    4200,
    ctx.budget.maxInputCharsPerCall,
  );
  const parsed = dimensionsSchema.safeParse(data);
  if (!parsed.success) return null;
  const byCode = new Map(docs.map((d) => [d.code.toUpperCase(), d]));
  const fbByKey = new Map(fallback.map((d) => [d.key, d]));
  const out: DimensionScore[] = [];
  for (const cfg of DIMENSIONS) {
    const raw = parsed.data.dimensions.find((d) => d.key === cfg.key);
    if (!raw) {
      const fb = fbByKey.get(cfg.key);
      if (fb) out.push(fb);
      continue;
    }
    const evidence = cfg.evidenceCap ? sanitizeRefs(raw.evidence, byCode) : [];
    const rawScore = clampScore(raw.score);
    const score = evidence.length === 0 && cfg.evidenceCap ? Math.min(rawScore, 30) : rawScore;
    const rationale = clip(raw.rationale, 650);
    out.push({
      key: cfg.key,
      name: cfg.name,
      weight: cfg.weight,
      description: cfg.description,
      score,
      raw_score: rawScore,
      rationale: evidence.length === 0 && cfg.evidenceCap ? `${rationale} (No verified citation is attached; capped at 30.)` : rationale,
      confidence: evidence.length === 0 && cfg.evidenceCap ? 'low' : raw.confidence,
      evidence,
      grounded: false,
      citations: [],
      unverified_count: 0,
      evidence_limited: evidence.length === 0,
      cap_applied: score !== rawScore,
      band: dimensionBand(score),
    });
  }
  return out;
}

// ── Debate ───────────────────────────────────────────────────────────────────

const briefSchema = z.object({
  thesis: z.string().min(10).max(500),
  points: z
    .array(
      z.object({
        claim: z.string().min(15).max(600),
        weight: z.enum(['major', 'minor']).catch('major'),
        evidence: z.array(refSchema).default([]),
      }),
    )
    .min(2)
    .max(4),
});

const openingSchema = z.object({ prosecution: briefSchema, defense: briefSchema });

function buildBrief(side: 'prosecution' | 'defense', raw: z.infer<typeof briefSchema>, byCode: Map<string, RuleDoc>, prefix: string): SideBrief {
  const points: ArgumentPoint[] = raw.points.map((p, i) => ({
    id: `${prefix}-${side === 'prosecution' ? 'P' : 'D'}${i + 1}`,
    side,
    claim: clip(p.claim, 560),
    evidence: sanitizeRefs(p.evidence, byCode),
    weight: p.weight,
    grounded: false,
    citations: [],
    unverified_count: 0,
  }));
  return { thesis: clip(raw.thesis, 460), points };
}

export async function llmOpening(
  ctx: LlmRunCtx,
  c: CaseInput,
  dims: DimensionScore[],
  exhibits: Exhibit[],
  docs: RuleDoc[],
): Promise<{ prosecution: SideBrief; defense: SideBrief } | null> {
  const digest = evidenceDigest(docs, ctx.budget.maxInputCharsPerCall - 4200);
  const data = await callStage(
    ctx,
    SYSTEM_COURT,
    `Write the opening statements of an adversarial hearing on this startup. Prosecution argues for KILL/PIVOT; defense argues the idea deserves a focused test. ` +
      `Each side: a thesis (2 sentences) and 3-4 numbered points (claim + weight major/minor + evidence citations with verbatim quotes). ` +
      `At least 2 points per side must carry citations. Address the weakest and strongest dimensions explicitly. ` +
      `JSON: {"prosecution":{"thesis","points":[{"claim","weight","evidence":[{"code","quote"}]}]},"defense":{...}}.\n\n` +
      `CASE:\n${caseBlock(c)}\n\nSCORECARD:\n${dims.map((d) => `${d.key}: ${d.score} (raw ${d.raw_score}) — ${clip(d.rationale, 160)} [${d.evidence.map((e) => e.code).join(',') || 'uncited'}]`).join('\n')}\n\n` +
      `EXHIBITS:\n${exhibits.map((e) => `${e.id} [${e.kind}] ${e.title}`).join('\n')}\n\nEVIDENCE DOSSIER:\n${digest}`,
    3000,
    ctx.budget.maxInputCharsPerCall,
  );
  const parsed = openingSchema.safeParse(data);
  if (!parsed.success) return null;
  const byCode = new Map(docs.map((d) => [d.code.toUpperCase(), d]));
  return {
    prosecution: buildBrief('prosecution', parsed.data.prosecution, byCode, 'OPN'),
    defense: buildBrief('defense', parsed.data.defense, byCode, 'OPN'),
  };
}

const rebuttalSchema = z.object({ prosecution: briefSchema, defense: briefSchema });

export async function llmRebuttal(
  ctx: LlmRunCtx,
  c: CaseInput,
  dims: DimensionScore[],
  round: number,
  transcript: DebateTranscript,
  docs: RuleDoc[],
): Promise<DebateRound | null> {
  const digest = evidenceDigest(docs, ctx.budget.maxInputCharsPerCall - 4600);
  const prior = transcript.rounds.map((r) => `Round ${r.round}: Pros — ${r.prosecution.thesis} / Def — ${r.defense.thesis}`).join('\n');
  const data = await callStage(
    ctx,
    SYSTEM_COURT,
    `Write cross-examination round ${round} of the hearing. Each side responds directly to the other's strongest point with 2-3 points, at least one cited with a verbatim quote. ` +
      `Do not repeat earlier points. JSON: {"prosecution":{"thesis","points":[{"claim","weight","evidence":[{"code","quote"}]}]},"defense":{...}}.\n\n` +
      `CASE:\n${caseBlock(c)}\n\nSCORECARD:\n${dims.map((d) => `${d.key}: ${d.score} — ${clip(d.rationale, 140)} [${d.evidence.map((e) => e.code).join(',') || 'uncited'}]`).join('\n')}\n\n` +
      `OPENING: Pros — ${transcript.opening.prosecution.thesis} Def — ${transcript.opening.defense.thesis}\n${prior}\n\nEVIDENCE DOSSIER:\n${digest}`,
    2400,
    ctx.budget.maxInputCharsPerCall,
  );
  const parsed = rebuttalSchema.safeParse(data);
  if (!parsed.success) return null;
  const byCode = new Map(docs.map((d) => [d.code.toUpperCase(), d]));
  return {
    round,
    prosecution: buildBrief('prosecution', parsed.data.prosecution, byCode, `R${round}`),
    defense: buildBrief('defense', parsed.data.defense, byCode, `R${round}`),
  };
}

// ── Ruling ───────────────────────────────────────────────────────────────────

const rulingSchema = z.object({
  verdict: z.enum(['BUILD', 'PIVOT', 'KILL']),
  headline: z.string().min(8).max(200),
  reasoning: z.string().min(40).max(1400),
  reasons: z
    .array(
      z.object({
        title: z.string().min(5).max(180),
        detail: z.string().min(15).max(600),
        evidence: z.array(refSchema).default([]),
      }),
    )
    .min(2)
    .max(5),
  kill_assumption: z.object({ assumption: z.string().min(10), why: z.string().min(10), test: z.string().min(10) }),
  change_conditions: z.array(z.string().min(8)).min(2).max(5),
  action_plan: z
    .array(z.object({ day: z.string().min(2), action: z.string().min(8), success_metric: z.string().min(4) }))
    .min(3)
    .max(6),
  pivots: z.array(z.object({ type: z.string().min(3), description: z.string().min(10) })).max(4).default([]),
});

export async function llmJudge(
  ctx: LlmRunCtx,
  c: CaseInput,
  dims: DimensionScore[],
  exhibits: Exhibit[],
  debate: DebateTranscript,
  scoringMeta: { rawScore: number; finalScore: number; capCount: number; groundingRate: number; verdict: Verdict },
  docs: RuleDoc[],
): Promise<JudgeRuling | null> {
  const digest = evidenceDigest(docs, ctx.budget.maxInputCharsPerCall - 5200);
  const debateText = [
    `Prosecution opening: ${debate.opening.prosecution.thesis} ${debate.opening.prosecution.points.map((p) => p.claim).join(' ')}`,
    `Defense opening: ${debate.opening.defense.thesis} ${debate.opening.defense.points.map((p) => p.claim).join(' ')}`,
    ...debate.rounds.map((r) => `Round ${r.round}: ${[...r.prosecution.points, ...r.defense.points].map((p) => p.claim).join(' ')}`),
  ]
    .join('\n')
    .slice(0, 4200);
  const data = await callStage(
    ctx,
    SYSTEM_COURT,
    `You are the judge. Deliver the ruling on this startup. The verdict bands are fixed by the weighted score: BUILD >= 68, PIVOT 45-67.9, KILL < 45. ` +
      `The weighted score is ${scoringMeta.finalScore} (raw ${scoringMeta.rawScore}), which corresponds to ${scoringMeta.verdict}. ` +
      `reasons: 3-4 grounds, each with 1-2 verbatim citations from the dossier (at least the strongest and weakest dimensions). ` +
      `kill_assumption: the single assumption that, if false, sinks the idea, plus a concrete 7-day test. change_conditions: what new evidence would move the verdict up. ` +
      `action_plan: 4 steps with time windows and measurable success metrics. pivots: 1-3 concrete pivots (empty only if truly none). ` +
      `JSON: {"verdict","headline","reasoning","reasons":[{"title","detail","evidence":[{"code","quote"}]}],"kill_assumption":{"assumption","why","test"},"change_conditions":[],"action_plan":[{"day","action","success_metric"}],"pivots":[{"type","description"}]}.\n\n` +
      `CASE:\n${caseBlock(c)}\n\nSCORECARD:\n${dims.map((d) => `${d.key}: ${d.score} (raw ${d.raw_score}, cap=${d.cap_applied}) — ${clip(d.rationale, 200)} [${d.evidence.map((e) => e.code).join(',') || 'uncited'}]`).join('\n')}\n\n` +
      `DEBATE:\n${debateText}\n\nEVIDENCE DOSSIER:\n${digest}`,
    3400,
    ctx.budget.maxInputCharsPerCall,
  );
  const parsed = rulingSchema.safeParse(data);
  if (!parsed.success) return null;
  const byCode = new Map(docs.map((d) => [d.code.toUpperCase(), d]));
  const r = parsed.data;
  return {
    verdict: r.verdict,
    headline: clip(r.headline, 180),
    reasoning: clip(r.reasoning, 1300),
    reasons: r.reasons.map((x) => ({
      title: clip(x.title, 170),
      detail: clip(x.detail, 560),
      evidence: sanitizeRefs(x.evidence, byCode),
      grounded: false,
      citations: [],
      unverified_count: 0,
    })),
    kill_assumption: r.kill_assumption,
    change_conditions: r.change_conditions.slice(0, 5),
    action_plan: r.action_plan.slice(0, 5),
    pivots: r.pivots.slice(0, 3),
    confidence: 'medium',
    claims_verified: false,
  };
}

export function describeLlm(cfg: LlmConfig): string {
  return cfg.label;
}

export { dimensionConfig };
