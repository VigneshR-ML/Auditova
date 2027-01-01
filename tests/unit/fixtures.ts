import { sha256Hex } from '@/lib/utils/crypto';
import type {
  ArgumentPoint,
  CaseInput,
  CitationAudit,
  DebateTranscript,
  DimensionScore,
  EvidenceRow,
  Exhibit,
  ReportPayload,
  SideBrief,
  VerifiedCitation,
} from '@/lib/types';

export const DOC_TEXT =
  'Independent dental clinics reconcile insurance payments and clinic ledgers by hand in spreadsheets, which takes days each month and leads to missed payments and expensive accounting fixes. Practice managers say the month-end close is the worst part of the job. Owners already pay bookkeepers between 400 and 900 dollars a month for cleanup.';

export const CASE_INPUT: CaseInput = {
  title: 'LedgerLens',
  one_liner: 'Automated bookkeeping reconciliation for independent dental clinics',
  description: 'LedgerLens reconciles insurance payments and clinic ledgers automatically.',
  customer: 'Independent dental clinic owners and office managers',
  business_model: 'B2B SaaS subscription',
  price_point: '$299/month per clinic',
  stage: 'Idea',
  geography: 'United States',
  founder_advantage: 'Ran a family dental clinic for six years.',
  links: [],
  notes: '',
};

export type EnvelopeEvidence = Pick<
  EvidenceRow,
  'code' | 'source' | 'source_label' | 'url' | 'title' | 'author' | 'published_at' | 'snippet' | 'content_hash' | 'retrieved_at'
>;

export const EVIDENCE_ROWS: EnvelopeEvidence[] = [
  {
    code: 'EV-01',
    source: 'hn',
    source_label: 'Hacker News',
    url: 'https://news.ycombinator.com/item?id=1',
    title: 'Dental clinic bookkeeping is stuck in spreadsheets',
    author: 'founder_x',
    published_at: '2025-11-02T10:00:00.000Z',
    snippet: 'Practice managers say the month-end close is the worst part of the job.',
    content_hash: sha256Hex(DOC_TEXT),
    retrieved_at: '2026-01-01T12:00:00.000Z',
  },
  {
    code: 'EV-02',
    source: 'web',
    source_label: 'Web',
    url: 'https://example.com/pricing',
    title: 'Clinic bookkeeping platforms pricing',
    author: null,
    published_at: null,
    snippet: 'Most small clinic bookkeeping platforms charge a monthly subscription of 299 dollars per location.',
    content_hash: sha256Hex('Most small clinic bookkeeping platforms charge a monthly subscription of 299 dollars per location.'),
    retrieved_at: '2026-01-01T12:00:01.000Z',
  },
];

const verified = (code: string, quote: string, url: string): VerifiedCitation => ({
  code,
  quote,
  status: 'verified',
  similarity: 1,
  matched_text: quote,
  url,
});

const QUOTE_PAIN = 'Practice managers say the month-end close is the worst part of the job';
const QUOTE_PRICE = 'Most small clinic bookkeeping platforms charge a monthly subscription of 299 dollars per location';

function dimension(
  key: string,
  name: string,
  weight: number,
  score: number,
  opts: Partial<DimensionScore> = {},
): DimensionScore {
  return {
    key,
    name,
    weight,
    description: 'dimension description',
    score,
    raw_score: score,
    rationale: `${name} rationale grounded in the evidence.`,
    confidence: 'medium',
    evidence: [{ code: 'EV-01', quote: QUOTE_PAIN }],
    evidence_limited: false,
    cap_applied: false,
    band: 'Adequate',
    grounded: true,
    citations: [verified('EV-01', QUOTE_PAIN, EVIDENCE_ROWS[0]!.url)],
    unverified_count: 0,
    ...opts,
  };
}

function point(id: string, side: ArgumentPoint['side'], claim: string, opts: Partial<ArgumentPoint> = {}): ArgumentPoint {
  return {
    id,
    side,
    claim,
    weight: 'major',
    evidence: [{ code: 'EV-01', quote: QUOTE_PAIN }],
    grounded: true,
    citations: [verified('EV-01', QUOTE_PAIN, EVIDENCE_ROWS[0]!.url)],
    unverified_count: 0,
    ...opts,
  };
}

function side(thesis: string, points: ArgumentPoint[]): SideBrief {
  return { thesis, points };
}

export const EXHIBITS: Exhibit[] = [
  {
    id: 'EX-01',
    kind: 'pain_point',
    title: 'Month-end close is manual and painful',
    detail: 'Clinic managers describe weeks of manual reconciliation.',
    strength: 'strong',
    evidence: [{ code: 'EV-01', quote: QUOTE_PAIN }],
    primary_url: EVIDENCE_ROWS[0]!.url,
    platform: 'Hacker News',
    grounded: true,
    citations: [verified('EV-01', QUOTE_PAIN, EVIDENCE_ROWS[0]!.url)],
    unverified_count: 0,
  },
  {
    id: 'EX-02',
    kind: 'pricing_signal',
    title: 'Incumbents charge about $299 per location',
    detail: 'Published pricing for clinic bookkeeping platforms.',
    strength: 'moderate',
    evidence: [{ code: 'EV-02', quote: QUOTE_PRICE }],
    primary_url: EVIDENCE_ROWS[1]!.url,
    platform: 'Web',
    grounded: true,
    citations: [verified('EV-02', QUOTE_PRICE, EVIDENCE_ROWS[1]!.url)],
    unverified_count: 0,
  },
];

export const DEBATE: DebateTranscript = {
  opening: {
    prosecution: side('The budget belongs to accountants, not clinic owners.', [
      point('P-O-1', 'prosecution', 'Clinic owners already outsource bookkeeping cleanup.'),
    ]),
    defense: side('Clinics feel the pain every month and already pay for it.', [
      point('D-O-1', 'defense', 'The month-end close is the worst part of the job for practice managers.'),
    ]),
  },
  rounds: [
    {
      round: 1,
      prosecution: side('The buyer may not be the clinic owner.', [
        point('P-R1-1', 'prosecution', 'Published pricing targets bookkeeping firms, not clinics.'),
      ]),
      defense: side('Owners control the practice budget.', [
        point('D-R1-1', 'defense', 'Practice managers describe the pain as theirs to solve.'),
      ]),
    },
  ],
};

export const AUDIT: CitationAudit = {
  total_claims: 10,
  grounded_claims: 9,
  ungrounded_claims: 1,
  total_citations: 15,
  verified: 14,
  fuzzy: 0,
  unverified: 1,
  missing_source: 0,
  grounding_rate: 0.9,
  citation_accuracy: 0.933,
  passed: true,
  unverified_claims: [
    { where: 'dimension:market_size', claim: 'Market size rationale', issues: ['No citation attached'] },
  ],
};

export function makeReport(overrides: Partial<ReportPayload> = {}): ReportPayload {
  const dimensions: DimensionScore[] = [
    dimension('pain_intensity', 'Pain intensity', 12, 78),
    dimension('willingness_to_pay', 'Willingness to pay', 12, 64),
    dimension('solution_gap', 'Solution gap', 12, 70),
    dimension('founder_market_fit', 'Founder-market fit', 12, 66),
    dimension('market_size', 'Market size', 8, 30, {
      raw_score: 71,
      cap_applied: true,
      evidence_limited: true,
      cap_reason: 'No verified source cited. Capped at 30.',
      evidence: [],
      grounded: false,
      citations: [],
      unverified_count: 0,
      band: 'Weak',
    }),
    dimension('urgency', 'Urgency', 8, 60),
    dimension('frequency', 'Frequency', 8, 62),
    dimension('defensibility', 'Defensibility', 8, 42),
    dimension('market_growth', 'Market growth', 4, 55),
    dimension('scalability', 'Scalability', 4, 60),
    dimension('clarity_of_target_customer', 'Clarity of target customer', 4, 74),
    dimension('behavior_change_required', 'Behaviour change required', 4, 52),
    dimension('mandatory_nature', 'Mandatory nature', 2, 50),
    dimension('incumbent_indifference', 'Incumbent indifference', 2, 48),
  ];

  return {
    version: 1,
    generated_at: '2026-01-01T12:05:00.000Z',
    engine: { id: 'rules', label: 'Rules engine · deterministic, keyless', is_rules: true },
    case: CASE_INPUT,
    intake: {
      problem: 'Manual bookkeeping reconciliation drains clinic staff time.',
      customer: CASE_INPUT.customer,
      offer: 'Automated reconciliation for clinics.',
      wedge: 'Independent dental clinics',
      business_model: CASE_INPUT.business_model,
      price_point: CASE_INPUT.price_point,
      hypotheses: ['Clinics feel the pain monthly.', 'Owners control the budget.'],
      riskiest_assumption: 'Clinic owners will pay $299/month directly.',
    },
    executive_summary: 'The public record supports real pain but thin proof of budget ownership.',
    verdict: 'PIVOT',
    score: 61.2,
    raw_score: 63.6,
    confidence: 'medium',
    strengths: ['Documented monthly pain'],
    risks: ['Budget ownership unclear'],
    scoring: {
      dimensions,
      raw_score: 63.6,
      final_score: 61.2,
      verdict: 'PIVOT',
      confidence: 'medium',
      weights_version: 'auditova-14-v1',
      rubric: 'Auditova 14-dimension weighted rubric',
    },
    exhibits: EXHIBITS,
    competitors: [],
    pain_points: [EXHIBITS[0]!],
    signals: [EXHIBITS[1]!],
    debate: DEBATE,
    ruling: {
      verdict: 'PIVOT',
      headline: 'Change the buyer before building',
      reasoning: 'Pain is real; willingness to pay directly is not yet evidenced.',
      reasons: [
        {
          title: 'The pain is documented',
          detail: 'Practice managers describe the month-end close as the worst part of the job.',
          evidence: [{ code: 'EV-01', quote: QUOTE_PAIN }],
          grounded: true,
          citations: [verified('EV-01', QUOTE_PAIN, EVIDENCE_ROWS[0]!.url)],
          unverified_count: 0,
        },
      ],
      kill_assumption: {
        assumption: 'Clinic owners will pay directly.',
        why: 'Accountants may control the budget.',
        test: 'Ask ten clinic owners to prepay for a pilot.',
      },
      change_conditions: ['Five paid pilots within a month.'],
      action_plan: [{ day: 'Days 1–14', action: 'Run ten buyer interviews.', success_metric: 'Five paid pilots.' }],
      pivots: [{ type: 'Buyer', description: 'Sell to bookkeeping firms serving clinics.' }],
      confidence: 'medium',
      claims_verified: true,
    },
    citation_audit: AUDIT,
    sources_queried: [
      { id: 'hn', label: 'Hacker News', status: 'ok', count: 12, note: '5 queries' },
      { id: 'web', label: 'Web search', status: 'skipped', count: 0, note: 'No key configured' },
    ],
    evidence_by_source: [
      { source: 'hn', label: 'Hacker News', count: 12 },
      { source: 'web', label: 'Web', count: 2 },
    ],
    limitations: ['No open-web search key was configured.'],
    judge_verdict_overridden: false,
    ...overrides,
  };
}

/** A structuredClone-based tamper helper for tests. */
export function cloneEnvelope<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
