// Shared domain types. Safe to import from both server and client code.

export type PlanId = 'free' | 'pro' | 'ultra';
export type Verdict = 'BUILD' | 'PIVOT' | 'KILL';
export type Confidence = 'high' | 'medium' | 'low';
export type RunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type CaseStatus = 'draft' | 'running' | 'ready' | 'failed';
export type CitationStatus = 'verified' | 'fuzzy' | 'unverified' | 'missing_source';

export interface CaseInput {
  title: string;
  one_liner: string;
  description: string;
  customer: string;
  business_model: string;
  price_point: string;
  stage: string;
  geography: string;
  founder_advantage: string;
  links: string[];
  notes: string;
}

export interface CaseRecord extends CaseInput {
  id: string;
  user_id: string;
  status: CaseStatus;
  latest_run_id: string | null;
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface RunStep {
  key: string;
  label: string;
  short: string;
}

export interface RunBudget {
  queries: number;
  maxEvidence: number;
  debateRounds: number;
  maxLlmCalls: number;
  maxInputCharsPerCall: number;
}

export interface RunUsage {
  llm_calls: number;
  input_tokens: number;
  output_tokens: number;
  queries: number;
  evidence_docs: number;
  [key: string]: number;
}

export interface RunRecord {
  id: string;
  case_id: string;
  user_id: string;
  version: number;
  title: string;
  plan: PlanId;
  engine: string;
  engine_label: string;
  status: RunStatus;
  steps: RunStep[];
  step_index: number;
  progress: number;
  current_step: string | null;
  case_snapshot: CaseInput;
  budget: RunBudget;
  usage: RunUsage;
  attempts: number;
  error: string | null;
  lease_until: string | null;
  heartbeat_at: string | null;
  started_at: string | null;
  completed_at: string | null;
  share_enabled: boolean;
  share_token: string | null;
  created_at: string;
}

// ── Citations & guard ────────────────────────────────────────────────────────

export interface EvidenceRef {
  code: string;
  quote: string;
}

export interface VerifiedCitation {
  code: string;
  quote: string;
  status: CitationStatus;
  similarity: number;
  matched_text?: string;
  evidence_id?: string;
  url?: string;
  title?: string;
  source?: string;
  source_label?: string;
}

export interface GuardedClaim {
  grounded: boolean;
  citations: VerifiedCitation[];
  unverified_count: number;
}

export interface GuardResult extends GuardedClaim {
  label: string;
  claim_text: string;
}

// ── Analysis artefacts ───────────────────────────────────────────────────────

export interface Intake {
  problem: string;
  customer: string;
  offer: string;
  wedge: string;
  business_model: string;
  price_point: string;
  hypotheses: string[];
  riskiest_assumption: string;
}

export type ExhibitKind =
  | 'pain_point'
  | 'demand_signal'
  | 'pricing_signal'
  | 'competitor'
  | 'market_signal'
  | 'risk_signal';

export interface Exhibit extends GuardedClaim {
  id: string;
  kind: ExhibitKind;
  title: string;
  detail: string;
  strength: 'strong' | 'moderate' | 'weak';
  evidence: EvidenceRef[];
  primary_url?: string;
  platform?: string;
}

export interface DimensionScore extends GuardedClaim {
  key: string;
  name: string;
  weight: number;
  description: string;
  score: number;
  raw_score: number;
  rationale: string;
  confidence: Confidence;
  evidence: EvidenceRef[];
  evidence_limited: boolean;
  cap_applied: boolean;
  cap_reason?: string;
  band: string;
}

export interface ScoringResult {
  dimensions: DimensionScore[];
  raw_score: number;
  final_score: number;
  verdict: Verdict;
  confidence: Confidence;
  weights_version: string;
  rubric: string;
}

export interface ArgumentPoint extends GuardedClaim {
  id: string;
  side: 'prosecution' | 'defense';
  claim: string;
  evidence: EvidenceRef[];
  weight: 'major' | 'minor';
}

export interface SideBrief {
  thesis: string;
  points: ArgumentPoint[];
}

export interface DebateRound {
  round: number;
  prosecution: SideBrief;
  defense: SideBrief;
}

export interface DebateTranscript {
  opening: { prosecution: SideBrief; defense: SideBrief };
  rounds: DebateRound[];
}

export interface JudgeReason extends GuardedClaim {
  title: string;
  detail: string;
  evidence: EvidenceRef[];
}

export interface JudgeRuling {
  verdict: Verdict;
  headline: string;
  reasoning: string;
  reasons: JudgeReason[];
  kill_assumption: { assumption: string; why: string; test: string };
  change_conditions: string[];
  action_plan: { day: string; action: string; success_metric: string }[];
  pivots: { type: string; description: string }[];
  confidence: Confidence;
  claims_verified?: boolean;
}

export interface UnverifiedClaim {
  where: string;
  claim: string;
  issues: string[];
}

export interface CitationAudit {
  total_claims: number;
  grounded_claims: number;
  ungrounded_claims: number;
  total_citations: number;
  verified: number;
  fuzzy: number;
  unverified: number;
  missing_source: number;
  grounding_rate: number;
  citation_accuracy: number;
  passed: boolean;
  unverified_claims: UnverifiedClaim[];
}

export interface SourceStatus {
  id: string;
  label: string;
  status: 'ok' | 'empty' | 'skipped' | 'error';
  count: number;
  note?: string;
}

export interface ReportPayload {
  version: 1;
  generated_at: string;
  engine: { id: string; label: string; model?: string; is_rules: boolean };
  case: CaseInput;
  intake: Intake;
  executive_summary: string;
  verdict: Verdict;
  score: number;
  raw_score: number;
  confidence: Confidence;
  strengths: string[];
  risks: string[];
  scoring: ScoringResult;
  exhibits: Exhibit[];
  competitors: Exhibit[];
  pain_points: Exhibit[];
  signals: Exhibit[];
  debate: DebateTranscript;
  ruling: JudgeRuling;
  citation_audit: CitationAudit;
  sources_queried: SourceStatus[];
  evidence_by_source: { source: string; label: string; count: number }[];
  limitations: string[];
  judge_verdict_overridden: boolean;
}

// ── Public evidence row (no full content in API responses) ───────────────────

export interface EvidenceRow {
  id: string;
  code: string;
  source: string;
  source_label: string;
  url: string;
  title: string;
  author: string | null;
  published_at: string | null;
  snippet: string | null;
  content_hash: string;
  kind: string;
  query: string | null;
  relevance: number;
  metadata: Record<string, unknown>;
  retrieved_at: string;
}

export interface ReportRecord {
  run_id: string;
  case_id: string;
  user_id: string;
  verdict: Verdict;
  score: number;
  raw_score: number;
  confidence: Confidence;
  summary: string;
  engine: string;
  engine_label: string;
  report: ReportPayload;
  grounding_rate: number;
  verified_citations: number;
  unverified_citations: number;
  total_citations: number;
  evidence_count: number;
  created_at: string;
}

export interface BillingState {
  plan: PlanId;
  status: string;
  current_period_start: string | null;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
  paddle_subscription_id: string | null;
  has_billing_account: boolean;
  billing_configured: boolean;
  dev_billing: boolean;
}
