import { ApiError } from "@/lib/api";
import type { Verdict } from "./auditova-types";

export type ReportSummary = {
  verdict: string;
  opportunity: number;
  confidence: number;
  evidenceCount: number;
};

export type CaseSummary = {
  id: string;
  title: string;
  latestReport: {
    id: string;
    summary: ReportSummary;
    freshUntil: string;
  } | null;
  cacheMode: string;
  updatedAt: string;
};

export type Entitlement = {
  capabilities?: string[];
  allowance: number;
  remaining: number;
  reserved: number;
  consumed: number;
  planCode: string;
};
export type SourcePlan = {
  source: string;
  status: string;
  reason: string;
  policyVersion?: string;
};
export type CaseDraft = {
  title: string;
  thesis: string;
  customerHint: string;
  geographies: string[];
  language: string;
  constraints: string[];
  excludedTerms: string[];
  requestedSources: string[];
  depth: "brief" | "full" | "deep";
  cacheMode: "allow" | "fresh" | "private";
};
export type Preflight = {
  sourcePlan: SourcePlan[];
  preview: {
    disposition: "fresh" | "cache_hit";
    reportId?: string;
    freshUntil?: string;
  };
  entitlement: Entitlement;
};
export type CaseCreated = {
  caseId: string;
  runId?: string;
  reportId?: string;
  disposition: "fresh" | "cache_hit";
  status?: string;
};
export type Run = {
  id: string;
  caseId: string;
  status: string;
  coverageStatus: string;
  sourcePlan: SourcePlan[];
  artifactId: string | null;
  error: { code: string; message: string } | null;
  stages: Array<{
    sequence: number;
    stage: string;
    status: string;
    message: string;
  }>;
};
export type ConflictReading = {
  id?: string;
  kind?: string;
  title?: string;
  summary?: string;
  pain_ids?: string[];
  evidence_urls?: string[];
  status?: string;
};
export type KnowledgeGraphNode = {
  id?: string;
  kind?: string;
  label?: string;
  verdict?: string;
  score?: number | null;
  version?: number | null;
};
export type KnowledgeGraphEdge = {
  from?: string;
  to?: string;
  kind?: string;
  count?: number;
};
export type KnowledgeGraph = {
  version?: number;
  previous_version?: number | null;
  nodes?: KnowledgeGraphNode[];
  edges?: KnowledgeGraphEdge[];
};
export type Report = {
  id: string;
  caseId: string;
  version: number;
  summary: ReportSummary;
  freshUntil: string;
  citationAuditBps: number;
  report: {
    niche?: string;
    top5?: Array<{
      pain?: {
        title?: string;
        description?: string;
        post_count?: number;
        unique_authors?: number;
        willingness_to_pay_signal?: string;
        current_solutions_mentioned?: string[];
        evidence_urls?: string[];
      };
      title?: string;
      final_score?: number;
      why_now?: string;
      why_you?: string;
      mvp_idea?: string;
      icp?: string;
      decision?: string;
      score_breakdown?: Record<string, number>;
      validation?: {
        hypothesis?: string;
        riskiest_unknown?: string;
        audience?: string;
        method?: string;
        success_threshold?: string;
        response_window_days?: number;
        target_count?: number;
      };
      falsification_criteria?: string[];
      prosecutor?: {
        claim?: string;
        citations?: string[];
        score_1_10?: number;
        swot?: { strengths?: string[]; weaknesses?: string[]; opportunities?: string[]; threats?: string[] };
      };
      defense?: {
        claim?: string;
        citations?: string[];
        score_1_10?: number;
        swot?: { strengths?: string[]; weaknesses?: string[]; opportunities?: string[]; threats?: string[] };
      };
      jev?: {
        choice?: string;
        p?: number;
        confidence?: number;
        reasons?: string[];
        constraint_scores?: Record<string, number>;
      };
      evidence?: {
        competitors?: Array<{ name?: string; note?: string; proof?: string; url?: string }>;
        pricing?: Array<{ note?: string; url?: string }>;
        facts?: Array<{
          claim?: string;
          title?: string;
          url?: string;
          snippet?: string;
        }>;
      };
    }>;
    conflicts?: ConflictReading[];
    epistemic?: {
      worth_threshold?: number;
      evidence_threshold?: number;
      methodology_version?: string;
      recorded_at?: string;
      conflict_count?: number;
    };
    knowledge_graph?: KnowledgeGraph;
  };
};
export type ComparedReport = {
  id: string;
  version: number;
  summary: ReportSummary;
  freshUntil: string;
  createdAt: string;
  citationAuditBps: number;
};
export type ReportComparison = { reports: ComparedReport[] };
export type ExportDownload = { url: string; expiresAt: string | null };

export function apiMessage(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "The request could not be completed. Try again shortly.";
}

export function asVerdict(value: string | undefined): Verdict {
  const normalized = value?.toUpperCase();
  return normalized === "BUILD" ||
    normalized === "TEST" ||
    normalized === "WATCH" ||
    normalized === "PASS"
    ? normalized
    : "WATCH";
}

export function displayDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

export type CampaignRecord = {
  id: string;
  caseId: string;
  reportId: string;
  slug: string;
  status: string;
  revision: number;
  content: {
    problemStatement: string;
    proposedOutcome: string;
    qualificationQuestion: string;
    responseOptions: string[];
    privacyUrl: string;
    primaryUnknown?: string;
    successCondition?: string;
    killCondition?: string;
  };
  consentConfig: {
    allowFeedback: boolean;
    allowEmail: boolean;
  };
  analyticsConfig: {
    allowExplicitCountry: boolean;
  };
  /**
   * Optional sharing metadata. The workspace renders it only when the API
   * returns it, and never assumes a sharing or revoke control exists.
   */
  shareUrl?: string | null;
  shareStatus?: string | null;
  revokedAt?: string | null;
  publishedAt: string | null;
  updatedAt: string;
};
export type CampaignAnalytics = {
  campaign: CampaignRecord;
  responseCount: number;
  responseCounts: Record<string, number>;
  consentedEmailCount: number;
};
export type ExportRecord = {
  id: string;
  reportId: string;
  format: string;
  status: string;
  expiresAt: string | null;
  errorCode: string | null;
  createdAt: string;
};
export type ShowcaseRecord = {
  id: string;
  reportId: string;
  slug: string;
  content: { title: string; summary: string; tags: string[] };
  moderationStatus: string;
  publicationStatus: string;
  rejectionReason: string | null;
  updatedAt: string;
};
export type Usage = {
  entitlement: Entitlement;
  entries: Array<{
    id: string;
    runId: string | null;
    action: string;
    amount: number;
    reason: string;
    createdAt: string;
  }>;
};
