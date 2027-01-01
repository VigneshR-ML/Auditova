// Resolves the Validated Idea Brief that research is decomposed from. The
// retrieval pipeline must never search the raw pitch: it searches either the
// brief compiled by the founder grilling loop or the deterministic brief
// derived from a manually filed case.

import type { CaseInput, IdeaBrief } from '@/lib/types';
import { deriveBriefFromCase } from '@/lib/grilling/brief';

export type ResearchBriefSource = 'validated_brief' | 'case_derived';

export interface ResolvedResearchBrief {
  brief: IdeaBrief;
  source: ResearchBriefSource;
}

export function resolveResearchBrief(c: CaseInput): ResolvedResearchBrief {
  const brief = c.validated_brief;
  if (brief && typeof brief === 'object' && typeof brief.icp === 'string' && brief.icp.trim().length > 0) {
    return {
      brief: {
        ...deriveBriefFromCase(c),
        ...brief,
        competitors: Array.isArray(brief.competitors) ? brief.competitors : [],
        key_claims: Array.isArray(brief.key_claims) ? brief.key_claims : [],
        risks: Array.isArray(brief.risks) ? brief.risks : [],
        unresolved: Array.isArray(brief.unresolved) ? brief.unresolved : [],
        generated_from: brief.generated_from ?? 'grill',
      },
      source: 'validated_brief',
    };
  }
  return { brief: deriveBriefFromCase(c), source: 'case_derived' };
}

/** Compact text block of the brief used in LLM prompts and audit payloads. */
export function briefBlock(brief: IdeaBrief): string {
  return [
    `ICP: ${brief.icp}`,
    `Problem: ${brief.problem}`,
    `Current workaround: ${brief.current_workaround}`,
    `Solution: ${brief.solution}`,
    `Pricing: ${brief.pricing}`,
    `Competitors: ${brief.competitors.length ? brief.competitors.join('; ') : 'None named'}`,
    `Distribution: ${brief.distribution}`,
    `Stage / geography: ${brief.stage} / ${brief.geography}`,
    `Founder advantage: ${brief.founder_advantage}`,
    brief.wtp_evidence ? `Willingness-to-pay evidence: ${brief.wtp_evidence}` : '',
    brief.retention ? `Retention: ${brief.retention}` : '',
    brief.riskiest_assumption ? `Riskiest assumption: ${brief.riskiest_assumption}` : '',
    `Key claims: ${brief.key_claims.length ? brief.key_claims.join(' | ') : 'None stated'}`,
    `Risks: ${brief.risks.length ? brief.risks.join(' | ') : 'None stated'}`,
  ]
    .filter(Boolean)
    .join('\n');
}
