export type GateVerdict = {
  choice: "worth_solving" | "not_worth" | "need_more_evidence";
  p: number;
  confidence: number;
  reasons: string[];
  constraint_scores: Record<string, number>;
};

export type Pain = {
  pain_id: string;
  title: string;
  description: string;
  niche: string;
  subreddit: string;
  post_url: string;
  post_ids: string[];
  author_ids?: string[];
  upvotes: number;
  num_comments: number;
  post_count: number;
  unique_authors: number;
  velocity_per_week: number;
  willingness_to_pay_signal: "none" | "implicit" | "explicit";
  relevance_score?: number;
  signal_strength?: number;
  evidence_urls: string[];
};

export type Debate = {
  claim: string;
  citations: string[];
  score_1_10: number;
};

export type Evidence = {
  competitors: Array<{ name?: string; note?: string }>;
  facts: Array<{ claim?: string; title?: string; url: string; snippet?: string }>;
};

export type RankedPain = {
  rank: number;
  pain: Pain;
  jev: GateVerdict | null;
  prosecutor: Debate | null;
  defense: Debate | null;
  evidence: Evidence | null;
  final_score: number;
  score_breakdown: Record<string, number>;
  mvp_idea: string;
  icp: string;
  why_now: string;
};

export type Report = {
  run_id: string;
  niche: string;
  created_at: string;
  top5: RankedPain[];
  dropped: Array<{ pain_id: string; title: string; final_score: number }>;
  stats: {
    total_posts?: number;
    unique_pains?: number;
    queries_run?: number;
    data_mode?: "live" | "keyless" | "demo";
    source_note?: string;
    requested_results?: number;
    returned_results?: number;
  };
};
