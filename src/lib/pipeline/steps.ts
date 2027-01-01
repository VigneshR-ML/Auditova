// The hearing's step plan. Persisted on each run so a run created under one
// plan always finishes with the plan it started with.

import { getPlan } from '@/lib/plans';
import type { PlanId, RunStep } from '@/lib/types';

export const MAX_STEP_ATTEMPTS = 3;
export const LEASE_SECONDS = 120;

export function buildSteps(plan: PlanId): RunStep[] {
  const rounds = getPlan(plan).debateRounds;
  const steps: RunStep[] = [
    { key: 'intake', label: 'Reading the filing', short: 'Intake' },
    { key: 'research_communities', label: 'Searching founder communities', short: 'Communities' },
    { key: 'research_web', label: 'Searching the open web', short: 'Open web' },
    { key: 'research_builders', label: 'Checking builders & submitted links', short: 'Builders' },
    { key: 'mine_evidence', label: 'Cataloguing exhibits', short: 'Exhibits' },
    { key: 'score_dimensions', label: 'Scoring 14 weighted dimensions', short: 'Scorecard' },
    { key: 'debate_opening', label: 'Opening statements', short: 'Opening' },
  ];
  for (let i = 1; i <= rounds; i++) {
    steps.push({ key: `debate_rebuttal_${i}`, label: `Cross-examination round ${i}`, short: `Round ${i}` });
  }
  steps.push(
    { key: 'citation_guard', label: 'Citation-faithfulness guard', short: 'Guard' },
    { key: 'judge', label: 'Judge’s ruling', short: 'Ruling' },
    { key: 'finalize', label: 'Sealing the record', short: 'Verdict' },
  );
  return steps;
}

export function isRebuttalStep(key: string): number | null {
  const m = key.match(/^debate_rebuttal_(\d+)$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}
