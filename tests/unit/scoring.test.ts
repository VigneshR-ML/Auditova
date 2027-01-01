import { describe, it, expect } from 'vitest';
import {
  DIMENSIONS,
  TOTAL_WEIGHT,
  EVIDENCE_CAP,
  WEIGHTS_VERSION,
  RUBRIC_NAME,
  dimensionConfig,
  clampScore,
  verdictForScore,
  verdictRange,
  dimensionBand,
  weightedScore,
  applyEvidenceCaps,
  computeConfidence,
  downgradeConfidence,
  verdictCopy,
} from '@/lib/courtroom/scoring';
import {
  PLANS,
  PLAN_ORDER,
  isPlanId,
  getPlan,
  formatPrice,
} from '@/lib/plans';
import type { DimensionScore, Verdict } from '@/lib/types';

function dim(overrides: Partial<DimensionScore> & { key?: string } = {}): DimensionScore {
  const key = overrides.key ?? 'pain_intensity';
  return {
    key,
    name: key,
    weight: 12,
    description: 'description',
    score: 50,
    raw_score: 50,
    rationale: 'rationale',
    confidence: 'medium',
    evidence: [{ code: 'EV-01', quote: 'quoted evidence' }],
    evidence_limited: false,
    cap_applied: false,
    band: 'Adequate',
    grounded: true,
    citations: [],
    unverified_count: 0,
    ...overrides,
  };
}

describe('dimension registry', () => {
  it('defines 14 unique dimensions whose weights sum to 100', () => {
    expect(DIMENSIONS).toHaveLength(14);
    expect(TOTAL_WEIGHT).toBe(100);
    expect(WEIGHTS_VERSION).toBe('auditova-14-v1');
    expect(RUBRIC_NAME).toContain('14-dimension');
    const keys = DIMENSIONS.map((d) => d.key);
    expect(new Set(keys).size).toBe(14);
    expect(DIMENSIONS.reduce((sum, d) => sum + d.weight, 0)).toBe(100);
    for (const d of DIMENSIONS) {
      expect(d.weight).toBeGreaterThan(0);
      expect(d.name.length).toBeGreaterThan(0);
      expect(d.description.length).toBeGreaterThan(10);
    }
  });

  it('caps every dimension except founder_market_fit', () => {
    const uncapped = DIMENSIONS.filter((d) => !d.evidenceCap).map((d) => d.key);
    expect(uncapped).toEqual(['founder_market_fit']);
    expect(EVIDENCE_CAP).toBe(30);
    expect(dimensionConfig('pain_intensity')?.weight).toBe(12);
    expect(dimensionConfig('founder_market_fit')?.evidenceCap).toBe(false);
    expect(dimensionConfig('does_not_exist')).toBeUndefined();
  });
});

describe('clampScore', () => {
  it('rounds to one decimal and clamps to 0–100', () => {
    expect(clampScore(61.26)).toBe(61.3);
    expect(clampScore(61.24)).toBe(61.2);
    expect(clampScore(-5)).toBe(0);
    expect(clampScore(140)).toBe(100);
    expect(clampScore(0)).toBe(0);
    expect(clampScore(100)).toBe(100);
    expect(clampScore(Number.NaN)).toBe(0);
    expect(clampScore(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('verdict bands', () => {
  it('maps scores at the exact boundaries', () => {
    expect(verdictForScore(100)).toBe('BUILD');
    expect(verdictForScore(68)).toBe('BUILD');
    expect(verdictForScore(67.9)).toBe('PIVOT');
    expect(verdictForScore(45)).toBe('PIVOT');
    expect(verdictForScore(44.9)).toBe('KILL');
    expect(verdictForScore(0)).toBe('KILL');
    expect(verdictForScore(-10)).toBe('KILL');
  });

  it('describes the three ranges without overlap', () => {
    expect(verdictRange('BUILD')).toBe('68–100');
    expect(verdictRange('PIVOT')).toBe('45–67.9');
    expect(verdictRange('KILL')).toBe('0–44.9');
  });

  it('exposes copy for every verdict', () => {
    for (const v of ['BUILD', 'PIVOT', 'KILL'] as Verdict[]) {
      const copy = verdictCopy(v);
      expect(copy.label.length).toBeGreaterThan(0);
      expect(copy.blurb.length).toBeGreaterThan(10);
      expect(copy.action.length).toBeGreaterThan(10);
    }
  });
});

describe('dimensionBand', () => {
  it('uses 75 / 55 / 35 thresholds', () => {
    expect(dimensionBand(100)).toBe('Strong');
    expect(dimensionBand(75)).toBe('Strong');
    expect(dimensionBand(74.9)).toBe('Adequate');
    expect(dimensionBand(55)).toBe('Adequate');
    expect(dimensionBand(54.9)).toBe('Thin');
    expect(dimensionBand(35)).toBe('Thin');
    expect(dimensionBand(34.9)).toBe('Weak');
    expect(dimensionBand(0)).toBe('Weak');
  });
});

describe('weightedScore', () => {
  it('computes a weighted average rounded to one decimal', () => {
    expect(weightedScore([{ weight: 50, score: 80 }, { weight: 50, score: 60 }])).toBe(70);
    expect(weightedScore([{ weight: 12, score: 78 }, { weight: 8, score: 30 }])).toBe(58.8);
    expect(weightedScore([{ weight: 1, score: 100 }, { weight: 2, score: 0 }])).toBe(33.3);
  });

  it('returns 0 for an empty set or zero total weight', () => {
    expect(weightedScore([])).toBe(0);
    expect(weightedScore([{ weight: 0, score: 90 }])).toBe(0);
  });

  it('normalises weights that do not sum to 100', () => {
    expect(weightedScore([{ weight: 1, score: 80 }, { weight: 3, score: 40 }])).toBe(50);
  });
});

describe('applyEvidenceCaps', () => {
  it('caps an uncited external-evidence dimension at 30 and flags it', () => {
    const [capped] = applyEvidenceCaps([dim({ key: 'pain_intensity', raw_score: 71, evidence: [], grounded: false })]);
    expect(capped?.score).toBe(30);
    expect(capped?.raw_score).toBe(71);
    expect(capped?.cap_applied).toBe(true);
    expect(capped?.evidence_limited).toBe(true);
    expect(capped?.cap_reason).toBe('No verified source cited. Capped at 30.');
    expect(capped?.band).toBe('Weak');
  });

  it('leaves an uncited score below the cap untouched but still evidence-limited', () => {
    const [low] = applyEvidenceCaps([
      dim({ key: 'market_size', raw_score: 20, evidence: [], grounded: false, band: 'Weak' }),
    ]);
    expect(low?.score).toBe(20);
    expect(low?.cap_applied).toBe(false);
    expect(low?.evidence_limited).toBe(true);
    expect(low?.cap_reason).toContain('Capped at 30');
  });

  it('does not cap a dimension that cites verified evidence', () => {
    const [ok] = applyEvidenceCaps([dim({ key: 'pain_intensity', raw_score: 71 })]);
    expect(ok?.score).toBe(71);
    expect(ok?.cap_applied).toBe(false);
    expect(ok?.evidence_limited).toBe(false);
    expect(ok?.cap_reason).toBeUndefined();
    expect(ok?.band).toBe('Adequate');
  });

  it('never caps founder_market_fit because it reads the founder pitch, not external evidence', () => {
    const [fmf] = applyEvidenceCaps([
      dim({ key: 'founder_market_fit', weight: 12, raw_score: 84, evidence: [], grounded: false }),
    ]);
    expect(fmf?.score).toBe(84);
    expect(fmf?.cap_applied).toBe(false);
    expect(fmf?.evidence_limited).toBe(true);
    expect(fmf?.cap_reason).toBeUndefined();
    expect(fmf?.band).toBe('Strong');
  });

  it('clamps raw scores above 100 when evidence is present', () => {
    const [hi] = applyEvidenceCaps([dim({ raw_score: 130 })]);
    expect(hi?.score).toBe(100);
    expect(hi?.band).toBe('Strong');
  });

  it('conservatively caps unknown dimension keys with no evidence', () => {
    const [unknown] = applyEvidenceCaps([dim({ key: 'mystery_dimension', raw_score: 77, evidence: [] })]);
    expect(unknown?.score).toBe(30);
    expect(unknown?.cap_applied).toBe(true);
  });

  it('cascades into the weighted final score and verdict', () => {
    // 14 dimensions, mostly strong raw scores except uncited pain_intensity (12)
    // and market_size (8): raw 71 -> 30 on both.
    const raw = DIMENSIONS.map((d) => {
      const uncited = d.key === 'pain_intensity' || d.key === 'market_size';
      const rawScore = uncited ? 71 : 75;
      return dim({
        key: d.key,
        weight: d.weight,
        score: rawScore,
        raw_score: rawScore,
        evidence: uncited ? [] : [{ code: 'EV-01', quote: 'q' }],
      });
    });
    const capped = applyEvidenceCaps(raw);
    // Raw weighted = 75 − (12+8)/100 × 4 = 74.2; capped = 75 − 0.12×45 − 0.08×45 = 66.0
    expect(weightedScore(raw)).toBe(74.2);
    expect(weightedScore(capped)).toBe(66);
    expect(verdictForScore(weightedScore(raw))).toBe('BUILD');
    expect(verdictForScore(weightedScore(capped))).toBe('PIVOT');
    expect(capped.filter((d) => d.cap_applied).map((d) => d.key)).toEqual(['pain_intensity', 'market_size']);
  });
});

describe('confidence', () => {
  it('scores strong grounding inputs as high', () => {
    expect(
      computeConfidence({
        citationAccuracy: 0.95,
        groundClaims: 12,
        dimensions: Array.from({ length: 14 }, () => ({ confidence: 'high' as const })),
        evidenceCount: 20,
      }),
    ).toBe('high');
  });

  it('scores thin outputs as low', () => {
    expect(
      computeConfidence({
        citationAccuracy: 0.4,
        groundClaims: 1,
        dimensions: [{ confidence: 'low' }],
        evidenceCount: 2,
      }),
    ).toBe('low');
  });

  it('downgrades one step and floors at low', () => {
    expect(downgradeConfidence('high')).toBe('medium');
    expect(downgradeConfidence('medium')).toBe('low');
    expect(downgradeConfidence('low')).toBe('low');
  });
});

describe('plan limits', () => {
  it('matches the published Free / Pro / Ultra limits', () => {
    expect(PLAN_ORDER).toEqual(['free', 'pro', 'ultra']);
    expect(PLANS.free).toMatchObject({
      auditsPerMonth: 3,
      maxActiveCases: 2,
      maxLinks: 3,
      queries: 8,
      maxEvidence: 30,
      debateRounds: 1,
      maxLlmCalls: 34,
      notesLimit: 3000,
      exports: false,
      shareLinks: false,
      priority: false,
    });
    expect(PLANS.pro).toMatchObject({
      auditsPerMonth: 25,
      maxActiveCases: 25,
      maxLinks: 10,
      queries: 20,
      maxEvidence: 70,
      debateRounds: 2,
      maxLlmCalls: 60,
      notesLimit: 8000,
      exports: true,
      shareLinks: true,
      priority: false,
    });
    expect(PLANS.ultra).toMatchObject({
      auditsPerMonth: 100,
      maxActiveCases: 200,
      maxLinks: 25,
      queries: 40,
      maxEvidence: 130,
      debateRounds: 3,
      maxLlmCalls: 95,
      notesLimit: 20000,
      exports: true,
      shareLinks: true,
      priority: true,
    });
  });

  it('falls back to Free for unknown or missing plan ids', () => {
    expect(isPlanId('pro')).toBe(true);
    expect(isPlanId('enterprise')).toBe(false);
    expect(isPlanId(null)).toBe(false);
    expect(getPlan('bogus').id).toBe('free');
    expect(getPlan(null).id).toBe('free');
    expect(getPlan(undefined).id).toBe('free');
    expect(getPlan('ultra').id).toBe('ultra');
  });

  it('formats monthly prices', () => {
    expect(formatPrice(0)).toBe('$0');
    expect(formatPrice(29)).toBe('$29');
    expect(formatPrice(99)).toBe('$99');
  });
});
