// The grilling decision tree. Every node is an unvalidated assumption the
// founder must settle before research starts. The tree is mapped from the raw
// pitch into ICP, acute pain/workaround, solution wedge, pricing, competitors,
// distribution, risks and factual claims — then walked in frontier rounds.

import type { GrillField } from '@/lib/types';

export interface CoreNodeDef {
  id: GrillField;
  field: GrillField;
  prereqs: GrillField[];
}

export interface GrillNode {
  id: string;
  field: GrillField;
  kind: 'core' | 'follow_up';
  parent?: string;
  prereqs: string[];
  status: 'pending' | 'resolved';
  resolved_value?: string;
  unresolved?: boolean;
  round_resolved?: number;
  created_round?: number;
}

export const CORE_NODES: CoreNodeDef[] = [
  { id: 'icp', field: 'icp', prereqs: [] },
  { id: 'pain', field: 'pain', prereqs: [] },
  { id: 'solution', field: 'solution', prereqs: [] },
  { id: 'stage_geo', field: 'stage_geo', prereqs: [] },
  { id: 'founder_advantage', field: 'founder_advantage', prereqs: [] },
  { id: 'pricing', field: 'pricing', prereqs: ['icp', 'pain', 'solution'] },
  { id: 'competitors', field: 'competitors', prereqs: ['solution', 'pain'] },
  { id: 'distribution', field: 'distribution', prereqs: ['icp'] },
  { id: 'risks', field: 'risks', prereqs: ['solution'] },
  { id: 'wtp_evidence', field: 'wtp_evidence', prereqs: ['pricing'] },
  { id: 'retention', field: 'retention', prereqs: ['solution', 'pricing'] },
  { id: 'claims', field: 'claims', prereqs: ['pricing', 'competitors'] },
  { id: 'riskiest_assumption', field: 'riskiest_assumption', prereqs: ['pain', 'pricing', 'distribution'] },
];

export const FIELD_ORDER: GrillField[] = CORE_NODES.map((n) => n.field);

export const FIELD_META: Record<GrillField, { label: string; title: string }> = {
  icp: { label: 'ICP', title: 'Who exactly is the buyer?' },
  pain: { label: 'Acute pain & current workaround', title: 'What acute pain are they working around today?' },
  solution: { label: 'Solution wedge', title: 'What is the single thing you will ship first?' },
  stage_geo: { label: 'Stage & geography', title: 'What stage are you at, and where do you sell first?' },
  founder_advantage: { label: 'Founder advantage', title: 'Why are you the right founder for this?' },
  pricing: { label: 'Pricing', title: 'What will you charge, and why will they pay it?' },
  competitors: { label: 'Competitors & substitutes', title: 'What do they use instead today?' },
  distribution: { label: 'Distribution', title: 'Where can you reach these buyers repeatedly?' },
  risks: { label: 'Technical & operational risks', title: 'What could stop this working in the real world?' },
  claims: { label: 'Factual claims to verify', title: 'Which factual claims must be true for this to work?' },
  wtp_evidence: { label: 'Willingness-to-pay evidence', title: 'What proof do you have that they will pay?' },
  retention: { label: 'Retention', title: 'Why will they keep paying?' },
  riskiest_assumption: { label: 'Riskiest assumption', title: 'Which assumption would kill this fastest if it were false?' },
};

export const FOLLOW_UP_ASKS: Record<GrillField, string> = {
  icp: 'Name the exact role, the kind of company, its size, and the event that makes them start looking for a fix.',
  pain: 'Describe one concrete recent moment a buyer hit this pain, what it cost them, and exactly what they did instead (tool, spreadsheet, or nothing).',
  solution: 'Name the single first workflow the product completes end-to-end and what the buyer gets at the end of it.',
  stage_geo: 'State your current stage (idea, prototype, live, revenue) and the first country or city you will sell in.',
  founder_advantage: 'Name any specific access, expertise, audience, or distribution you already have — or say none and it will be treated as a risk.',
  pricing: 'Give the price, billing period, and unit (seat, company, usage) — or say not yet and pricing stays an open question.',
  competitors: 'List the named tools, services, or manual substitutes a buyer would compare you with.',
  distribution: 'Name one reachable channel and the first 20 buyers you could contact there this month.',
  risks: 'Name the hardest technical or operational failure mode and the cheapest test that would expose it.',
  claims: 'List each factual claim (market size, budgets, competitor gap, growth) that must be true for this to work.',
  wtp_evidence: 'Describe any real commitment you have seen — paid pilot, pre-order, letter of intent, deposit — or say none yet.',
  retention: 'Explain why the buyer’s need recurs and how often, or say it is a one-off.',
  riskiest_assumption: 'Name the single assumption that would kill the idea fastest if it turned out to be false.',
};

/** Escalated fallback when a follow-up is still vague: settled, but flagged unresolved. */
export const ESCALATIONS: Record<GrillField, string> = {
  icp: 'Not yet narrowed — interview 10 potential buyers to confirm the exact role, company type, and buying trigger.',
  pain: 'Assume the pain is unverified — collect 5 concrete recent incidents from buyers before building.',
  solution: 'Assume the wedge is unproven — run a concierge test of the single core workflow before automating it.',
  stage_geo: 'Stage not confirmed — assume idea stage; geography not specified until a first market is chosen.',
  founder_advantage: 'No founder advantage identified — assume none and let speed of learning be the edge.',
  pricing: 'Not yet validated — run a paid pilot priced against the current workaround before locking a price.',
  competitors: 'Current workaround (manual process or spreadsheets) — no competitor named; research must map alternatives.',
  distribution: 'No channel validated — test direct outreach with 20 ICP conversations before broadening.',
  risks: 'No specific risk confirmed — test the core workflow manually before automating it.',
  claims: 'Demand exists for the solution among the ICP; buyers will pay the stated price; the current workaround is inadequate',
  wtp_evidence: 'Nothing yet — treat willingness to pay as unproven and test it with a paid-pilot commitment.',
  retention: 'Assume the need recurs only when the trigger event happens; validate repeat usage during the pilot.',
  riskiest_assumption: 'Buyers will not switch from their current workaround — test a paid-pilot commitment first.',
};
