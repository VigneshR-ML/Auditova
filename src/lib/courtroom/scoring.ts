import type { Confidence, DimensionScore, Verdict } from '@/lib/types';

export interface DimensionConfig {
  key: string;
  name: string;
  weight: number; // percentage points, sums to 100
  /** When true, a score with zero verified citations is capped (see EVIDENCE_CAP). */
  evidenceCap: boolean;
  description: string;
  highMeans: string;
  lowMeans: string;
}

export const WEIGHTS_VERSION = 'auditova-14-v1';
export const RUBRIC_NAME = 'Auditova 14-dimension weighted rubric';

/**
 * Fourteen weighted dimensions adapted from TweakIdea's public evaluation
 * registry (MIT). All weights sum to 100. "Higher is better for the venture" is
 * applied consistently, including for dimensions that measure friction.
 */
export const DIMENSIONS: DimensionConfig[] = [
  {
    key: 'pain_intensity',
    name: 'Pain Intensity',
    weight: 12,
    evidenceCap: true,
    description: 'How badly the target customer feels the problem, judged by cited complaints, workarounds and spend.',
    highMeans: 'Customers describe acute, recurring pain and already pay or hack around it.',
    lowMeans: 'Pain is mild, inferred only from the founder’s pitch, or not voiced anywhere public.',
  },
  {
    key: 'willingness_to_pay',
    name: 'Willingness to Pay',
    weight: 12,
    evidenceCap: true,
    description: 'Evidence that buyers already spend real money on this class of solution.',
    highMeans: 'Multiple cited price points from comparable products and buyers paying today.',
    lowMeans: 'No pricing evidence anywhere; willingness to pay is assumed.',
  },
  {
    key: 'solution_gap',
    name: 'Solution Gap',
    weight: 12,
    evidenceCap: true,
    description: 'Whether existing alternatives leave a real, specific opening for this product.',
    highMeans: 'Competitors exist (proving demand) but leave a clear, evidenced gap.',
    lowMeans: 'Either no market exists or the space is crowded with no differentiated wedge.',
  },
  {
    key: 'founder_market_fit',
    name: 'Founder–Market Fit',
    weight: 12,
    evidenceCap: false,
    description: 'Why this team is unusually positioned to build and sell this. Based on the founder’s stated advantage.',
    highMeans: 'Specific, hard-won domain access, distribution or insight the founder actually has.',
    lowMeans: 'No stated advantage, or a generic claim anyone could make.',
  },
  {
    key: 'urgency',
    name: 'Urgency',
    weight: 8,
    evidenceCap: true,
    description: 'How soon the buyer must act.',
    highMeans: 'A deadline, trigger event or active search is evidenced.',
    lowMeans: 'A someday problem with no forcing function.',
  },
  {
    key: 'frequency',
    name: 'Frequency',
    weight: 8,
    evidenceCap: true,
    description: 'How often the problem occurs.',
    highMeans: 'Daily or weekly occurrence, evidenced in cited sources.',
    lowMeans: 'Rare or one-off need.',
  },
  {
    key: 'market_size',
    name: 'Market Size',
    weight: 8,
    evidenceCap: true,
    description: 'Size and ceiling of the addressable market, grounded in cited figures rather than top-down hype.',
    highMeans: 'Credible cited figures show a large addressable market.',
    lowMeans: 'No credible sizing evidence, or clearly niche demand.',
  },
  {
    key: 'defensibility',
    name: 'Defensibility',
    weight: 8,
    evidenceCap: true,
    description: 'Moats and staying power once the idea is proven.',
    highMeans: 'Evidenced structural advantage: data, network, switching costs, regulation or distribution.',
    lowMeans: 'Trivially cloneable; only a head start.',
  },
  {
    key: 'market_growth',
    name: 'Market Growth',
    weight: 4,
    evidenceCap: true,
    description: 'Whether the category has a tailwind.',
    highMeans: 'Cited growth, funding, regulation or technology shift is expanding the category.',
    lowMeans: 'Flat or declining category, or no evidence either way.',
  },
  {
    key: 'scalability',
    name: 'Scalability',
    weight: 4,
    evidenceCap: true,
    description: 'Ability to grow revenue without linear headcount or services cost.',
    highMeans: 'Software-like leverage or repeatable distribution, supported by the model and evidence.',
    lowMeans: 'Services-heavy or bespoke delivery with no leverage in sight.',
  },
  {
    key: 'clarity_of_target_customer',
    name: 'Clarity of Target Customer',
    weight: 4,
    evidenceCap: true,
    description: 'How precisely the buyer and user are defined, and whether evidence matches that segment.',
    highMeans: 'A narrow, named buyer whose voice appears in the cited evidence.',
    lowMeans: '“Everyone” or an undefined segment.',
  },
  {
    key: 'behavior_change_required',
    name: 'Behavior Change Required',
    weight: 4,
    evidenceCap: true,
    description: 'How much change adoption demands. Higher score = less behavior change.',
    highMeans: 'Fits an existing workflow and budget line.',
    lowMeans: 'Requires buyers to adopt a new habit, category or budget.',
  },
  {
    key: 'mandatory_nature',
    name: 'Mandatory Nature',
    weight: 2,
    evidenceCap: true,
    description: 'Whether adoption is required by regulation, compliance or contractual obligation.',
    highMeans: 'A cited rule or contract forces the purchase.',
    lowMeans: 'Purely discretionary purchase.',
  },
  {
    key: 'incumbent_indifference',
    name: 'Incumbent Indifference',
    weight: 2,
    evidenceCap: true,
    description: 'Whether large incumbents are structurally motivated to ignore this segment.',
    highMeans: 'Segment is too small, too niche or too different for incumbents to prioritize.',
    lowMeans: 'Incumbents are actively serving or could trivially absorb it.',
  },
];

export const TOTAL_WEIGHT = DIMENSIONS.reduce((sum, d) => sum + d.weight, 0);
export const EVIDENCE_CAP = 30;

export function dimensionConfig(key: string): DimensionConfig | undefined {
  return DIMENSIONS.find((d) => d.key === key);
}

export function clampScore(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.min(100, Math.max(0, Math.round(score * 10) / 10));
}

/** BUILD / PIVOT / KILL bands on the 0–100 final (evidence-capped) score. */
export function verdictForScore(score: number): Verdict {
  if (score >= 68) return 'BUILD';
  if (score >= 45) return 'PIVOT';
  return 'KILL';
}

export function verdictRange(verdict: Verdict): string {
  return verdict === 'BUILD' ? '68–100' : verdict === 'PIVOT' ? '45–67.9' : '0–44.9';
}

export function dimensionBand(score: number): string {
  if (score >= 75) return 'Strong';
  if (score >= 55) return 'Adequate';
  if (score >= 35) return 'Thin';
  return 'Weak';
}

/** Deterministic weighted average. */
export function weightedScore(dimensions: Pick<DimensionScore, 'weight' | 'score'>[]): number {
  const total = dimensions.reduce((sum, d) => sum + d.weight, 0);
  if (total === 0) return 0;
  const score = dimensions.reduce((sum, d) => sum + d.weight * d.score, 0) / total;
  return Math.round(score * 10) / 10;
}

/**
 * Apply evidence caps: a dimension that requires external evidence but carries
 * zero verified citations cannot score above EVIDENCE_CAP (30), no matter how
 * confident the model felt. This is where the citation guard changes outcomes.
 */
export function applyEvidenceCaps<T extends DimensionScore>(dimensions: T[]): T[] {
  return dimensions.map((d) => {
    const cfg = dimensionConfig(d.key);
    const requiresEvidence = cfg ? cfg.evidenceCap : true;
    if (requiresEvidence && d.evidence.length === 0) {
      const finalScore = Math.min(d.raw_score, EVIDENCE_CAP);
      return {
        ...d,
        score: finalScore,
        cap_applied: d.raw_score > EVIDENCE_CAP,
        evidence_limited: true,
        cap_reason: `No verified source cited. Capped at ${EVIDENCE_CAP}.`,
        band: dimensionBand(finalScore),
      };
    }
    return {
      ...d,
      score: clampScore(d.raw_score),
      cap_applied: false,
      evidence_limited: d.evidence.length === 0,
      band: dimensionBand(d.raw_score),
    };
  });
}

const CONF_VALUE: Record<Confidence, number> = { high: 1, medium: 0.6, low: 0.25 };

export interface ConfidenceInput {
  citationAccuracy: number;
  groundClaims: number;
  dimensions: Pick<DimensionScore, 'confidence'>[];
  evidenceCount: number;
}

export function computeConfidence(input: ConfidenceInput): Confidence {
  let points = 0;
  if (input.citationAccuracy >= 0.9) points += 2;
  else if (input.citationAccuracy >= 0.75) points += 1;

  const avg =
    input.dimensions.length === 0
      ? 0
      : input.dimensions.reduce((sum, d) => sum + (CONF_VALUE[d.confidence] ?? 0), 0) / input.dimensions.length;
  if (avg >= 0.7) points += 2;
  else if (avg >= 0.45) points += 1;

  if (input.groundClaims >= 10) points += 2;
  else if (input.groundClaims >= 5) points += 1;

  if (input.evidenceCount >= 15) points += 1;
  else if (input.evidenceCount < 5) points -= 1;

  if (points >= 6) return 'high';
  if (points >= 3) return 'medium';
  return 'low';
}

export function downgradeConfidence(c: Confidence): Confidence {
  return c === 'high' ? 'medium' : c === 'medium' ? 'low' : 'low';
}

export function verdictCopy(verdict: Verdict): { label: string; blurb: string; action: string } {
  switch (verdict) {
    case 'BUILD':
      return {
        label: 'Build',
        blurb: 'The evidence supports proceeding to a focused build or a paid pilot.',
        action: 'Proceed, but instrument the kill assumption first.',
      };
    case 'PIVOT':
      return {
        label: 'Pivot',
        blurb: 'The core insight may be real, but the current form needs a material change.',
        action: 'Change one variable — customer, wedge, model or channel — and re-run.',
      };
    default:
      return {
        label: 'Kill',
        blurb: 'The evidence does not support the idea in its current form.',
        action: 'Stop. Do not spend another month on this version.',
      };
  }
}
