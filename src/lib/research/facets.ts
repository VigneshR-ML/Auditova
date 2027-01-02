// Facet decomposition of the Validated Idea Brief. Each facet is one
// domain-scoped query for a distinct evidence angle: acute pain, competitor
// pricing/alternatives, market size/growth, failure lessons, and the founder's
// own factual claims. Facet counts are bounded by plan (free 4 / pro 5 / ultra 6).

import type { IdeaBrief, PlanId, RetrievalFacet } from '@/lib/types';
import { keywordStem } from '@/lib/utils/text';

export type FacetKind = RetrievalFacet['facet'];

/** Domains a facet is allowed to search. */
export const FACET_DOMAINS: Record<FacetKind, string[]> = {
  pain: ['reddit.com', 'ycombinator.com', 'g2.com', 'capterra.com'],
  competitor: ['g2.com', 'capterra.com', 'reddit.com', 'ycombinator.com'],
  market: [
    'statista.com',
    'grandviewresearch.com',
    'mckinsey.com',
    'deloitte.com',
    'techcrunch.com',
    'reuters.com',
    'forbes.com',
    'arxiv.org',
  ],
  failure: ['reddit.com', 'ycombinator.com', 'techcrunch.com', 'cbinsights.com', 'hbr.org', 'medium.com'],
  claim: ['reddit.com', 'ycombinator.com', 'g2.com', 'capterra.com', 'arxiv.org'],
};

export const PUBMED_DOMAIN = 'pubmed.ncbi.nlm.nih.gov';

const MEDICAL_RE =
  /\b(?:health|healthcare|medical|medicine|clinical|clinic|clinics|patient|patients|hospital|hospitals|doctor|doctors|physician|physicians|nurse|nurses|therapy|therapist|therapists|mental|diagnosis|diagnoses|diagnostic|diagnostics|drug|drugs|pharma|pharmaceutical|pharmaceuticals|disease|diseases|symptom|symptoms|treatment|treatments|dentist|dentists|dental|telehealth|ehr|emr|hipaa|fda|wellness|nutrition|prescription|prescriptions|surgeon|surgery|rehab)\b/i;

const STOPWORDS = new Set(
  `a an the and or but if then than that this these those of to in on for with without from by at as is are was were be been being it its their there here they them we our us you your i my me he she his her not no yes do does did done have has had having can could should would will just about into over under again more most some such only own same so too very s t don now up down out off why how what when where which who whom while because before after above below between through during until against among across per via etc using use used helps help helping make makes making made build builds building built create creates creating created get gets getting got run runs running powered based simple simply easier easy better best new next like unlike hand hands day days week weeks month months year years time times take takes taking took give gives giving gave want wants wanted need needs needed look looks looking let lets put puts thing things way ways lot lots really actually still even ever never always often usually quite pretty`
    .split(/\s+/)
    .filter(Boolean),
);

/** Boilerplate words in facet templates that should not count as topic keywords. */
const FACET_BOILERPLATE = new Set([
  'complaint', 'complaints', 'workaround', 'alternatives', 'alternative', 'pricing', 'price', 'prices',
  'market', 'size', 'growth', 'failure', 'postmortem', 'post', 'mortem', 'lessons', 'lesson', 'startup',
  'startups', 'evidence', 'survey', 'benchmark', 'data', 'study', 'studies', 'report', 'reports',
  'frustrated', 'recommendation', 'recommendations', 'switching', 'comparison', 'forecast', 'cagr',
  'billion', 'million', 'willing', 'pay', 'budget', 'expensive', 'failed', 'shut', 'wrong', 'churn',
  'statistics', 'tips', 'guide', 'best', 'top', 'software', 'platform', 'tool', 'tools', 'app', 'apps',
  // Internal brief wording must not displace the actual customer/problem
  // terms in a search query.
  'potential', 'signal', 'validate', 'validated', 'validating', 'buyer', 'buyers', 'feels', 'feel',
  'established', 'unknown', 'current', 'today', 'yet', 'not', 'described', 'problem', 'pain', 'research',
  'must', 'controls', 'check',
]);

function stemOf(token: string): string {
  return keywordStem(token.toLowerCase());
}

/** Salient topic tokens from free text, in order, deduped by stem. */
export function salient(text: string | null | undefined, max = 5): string[] {
  const raw = String(text || '').toLowerCase().match(/[a-z0-9][a-z0-9+#'-]*/g) ?? [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const tokenRaw of raw) {
    const token = tokenRaw.replace(/^['-]+|['-]+$/g, '');
    if (token.length < 2) continue;
    if (/^\d+$/.test(token) && token.length < 2) continue;
    if (STOPWORDS.has(token) || FACET_BOILERPLATE.has(token)) continue;
    const stem = stemOf(token);
    if (seen.has(stem)) continue;
    seen.add(stem);
    out.push(token);
    if (out.length >= max) break;
  }
  return out;
}

export function medicalContext(brief: IdeaBrief): boolean {
  const text = [
    brief.icp,
    brief.problem,
    brief.current_workaround,
    brief.solution,
    brief.key_claims.join(' '),
    brief.risks.join(' '),
    brief.retention ?? '',
    brief.riskiest_assumption ?? '',
  ].join(' ');
  return MEDICAL_RE.test(text);
}

function cleanPhrase(parts: (string | string[])[]): string {
  const words: string[] = [];
  for (const part of parts) {
    if (Array.isArray(part)) words.push(...part);
    else words.push(...salient(part, 6));
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const w of words) {
    const key = stemOf(w);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(w);
  }
  return out.join(' ').replace(/\s+/g, ' ').trim();
}

function finishQuery(query: string): string {
  const q = query.replace(/["“”]+/g, '').replace(/\s+/g, ' ').trim();
  return q.length > 220 ? q.slice(0, 220).replace(/\s+\S*$/, '') : q;
}

function personaOf(brief: IdeaBrief): string {
  return cleanPhrase([salient(brief.icp, 4)]) || cleanPhrase([salient(brief.solution, 3)]) || 'target customers';
}

function painOf(brief: IdeaBrief): string {
  return (
    cleanPhrase([salient(brief.problem, 3), salient(brief.current_workaround, 2)]) ||
    cleanPhrase([salient(brief.problem, 5)]) ||
    'manual work'
  );
}

function categoryOf(brief: IdeaBrief): string {
  const named = brief.competitors
    .map((c) => c.replace(/[^\p{L}\p{N}\s.+-]/gu, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 2);
  if (named.length > 0) return named.join(' ');
  return cleanPhrase([salient(brief.solution, 4), salient(brief.icp, 3)]) || 'incumbent software';
}

function industryOf(brief: IdeaBrief): string {
  const geo = brief.geography && !/not specified/i.test(brief.geography) ? salient(brief.geography, 1) : [];
  return (
    cleanPhrase([salient(brief.solution, 2), salient(brief.icp, 3), salient(brief.problem, 2), geo]) ||
    cleanPhrase([salient(brief.solution, 4)]) ||
    'target market'
  );
}

function modelOf(brief: IdeaBrief): string {
  return cleanPhrase([salient(brief.solution, 3), salient(brief.icp, 2)]) || categoryOf(brief);
}

function claimOf(claim: string): string {
  return cleanPhrase([salient(claim, 7)]) || 'demand claim';
}

/** Domains for a facet, adding PubMed only when the idea is medical/health. */
export function domainsForFacet(kind: FacetKind, brief: IdeaBrief): string[] {
  const domains = [...FACET_DOMAINS[kind]];
  if ((kind === 'market' || kind === 'claim') && medicalContext(brief) && !domains.includes(PUBMED_DOMAIN)) {
    domains.push(PUBMED_DOMAIN);
  }
  return domains;
}

export function facetLimitForPlan(planId: PlanId | string): number {
  if (planId === 'ultra') return 6;
  if (planId === 'pro') return 5;
  return 4;
}

/**
 * Decompose the Validated Idea Brief into 4–6 facet queries. The raw pitch is
 * never consulted: every angle comes from brief fields.
 */
export function buildFacets(brief: IdeaBrief, planId: PlanId | string): RetrievalFacet[] {
  const limit = facetLimitForPlan(planId);
  const persona = personaOf(brief);
  const pain = painOf(brief);
  const category = categoryOf(brief);
  const industry = industryOf(brief);
  const model = modelOf(brief);

  const facets: RetrievalFacet[] = [
    {
      id: 'pain',
      facet: 'pain',
      query: finishQuery(`${persona} ${pain} complaint OR workaround`),
      domains: domainsForFacet('pain', brief),
      rationale: 'Acute pain and today’s workaround described by the ICP',
    },
    {
      id: 'competitor',
      facet: 'competitor',
      query: finishQuery(`${category} pricing complaints OR alternatives`),
      domains: domainsForFacet('competitor', brief),
      rationale: 'Pricing complaints and alternatives for named competitors',
    },
    {
      id: 'market',
      facet: 'market',
      query: finishQuery(`${industry} market size OR growth`),
      domains: domainsForFacet('market', brief),
      rationale: 'Market size and growth evidence for the niche',
    },
    {
      id: 'failure',
      facet: 'failure',
      query: finishQuery(`${model} startup failure postmortem OR lessons`),
      domains: domainsForFacet('failure', brief),
      rationale: 'Failure postmortems and lessons from similar startups',
    },
  ];

  const claims = brief.key_claims.map((c) => c.trim()).filter((c) => c.length > 3);
  let claimIndex = 0;
  for (const claim of claims) {
    if (facets.length >= limit) break;
    claimIndex += 1;
    facets.push({
      id: `claim_${claimIndex}`,
      facet: 'claim',
      query: finishQuery(`${claimOf(claim)} evidence OR survey`),
      domains: domainsForFacet('claim', brief),
      rationale: `Verify founder claim: ${claim}`,
    });
  }

  // Fill remaining slots (no / few key claims stated) with concrete angles
  // derived from the brief so the plan always emits its full facet count.
  const fillers: RetrievalFacet[] = [
    {
      id: 'claim_pricing',
      facet: 'claim',
      query: finishQuery(`${persona} ${category} too expensive OR pricing complaint`),
      domains: domainsForFacet('claim', brief),
      rationale: 'Willingness to pay / pricing complaint signal',
    },
    {
      id: 'pain_workaround',
      facet: 'pain',
      query: finishQuery(`${persona} ${pain} spreadsheet OR manual OR frustrating`),
      domains: domainsForFacet('pain', brief),
      rationale: 'Manual workaround friction for the ICP',
    },
    {
      id: 'competitor_switching',
      facet: 'competitor',
      query: finishQuery(`${category} switching from OR alternative to`),
      domains: domainsForFacet('competitor', brief),
      rationale: 'Switching behaviour away from incumbents',
    },
  ];
  for (const filler of fillers) {
    if (facets.length >= limit) break;
    facets.push(filler);
  }
  return facets.slice(0, limit);
}

function topicOfFacet(facet: RetrievalFacet, brief: IdeaBrief): string {
  switch (facet.facet) {
    case 'pain':
      return cleanPhrase([personaOf(brief), salient(brief.problem, 3)]) || 'customer pain';
    case 'competitor':
      return categoryOf(brief);
    case 'market':
      return industryOf(brief);
    case 'failure':
      return modelOf(brief);
    case 'claim':
      return (
        cleanPhrase([salient(facet.query, 6)]) ||
        claimOf(brief.key_claims[0] ?? brief.solution)
      );
  }
}

const GAP_TEMPLATES: Record<FacetKind, [string, string]> = {
  pain: ['frustrated OR looking for recommendation', 'willing to pay OR budget OR too expensive'],
  competitor: ['switching from OR alternative to OR comparison', 'pricing per month OR price increase OR too expensive'],
  market: ['market report OR growth rate OR forecast', 'market size billion OR CAGR OR industry report'],
  failure: ['failed OR shut down OR post-mortem', 'lessons learned OR what went wrong OR churn'],
  claim: ['evidence OR data OR study', 'survey OR statistics OR report'],
};

/**
 * Refinement queries for retries. Targets the least-covered facets (fewest
 * survivors) with a synonym/frustration phrasing on the first retry and a
 * willingness-to-pay / lessons phrasing on the second.
 */
export function buildGapFacets(input: {
  brief: IdeaBrief;
  facets: RetrievalFacet[];
  facetSurvivors: Record<string, number>;
  /** 0 for the first refinement pass, 1 for the second. */
  retryIndex: number;
}): RetrievalFacet[] {
  const { brief, facets, facetSurvivors, retryIndex } = input;
  if (facets.length === 0) return [];
  const variant = retryIndex <= 0 ? 0 : 1;
  const ranked = facets
    .map((facet, index) => ({ facet, index, survivors: facetSurvivors[facet.id] ?? 0 }))
    .sort((a, b) => a.survivors - b.survivors || a.index - b.index);
  const picked = ranked.slice(0, Math.min(2, ranked.length));
  const existing = new Set(facets.map((f) => f.query.toLowerCase()));
  return picked.map(({ facet }, i) => {
    const topic = topicOfFacet(facet, brief);
    const query = finishQuery(`${topic} ${GAP_TEMPLATES[facet.facet][variant]}`);
    const uniqueQuery = existing.has(query.toLowerCase()) ? finishQuery(`${query} review`) : query;
    existing.add(uniqueQuery.toLowerCase());
    return {
      id: `gap_${facet.id}_${retryIndex + 1}_${i + 1}`,
      facet: facet.facet,
      query: uniqueQuery,
      domains: [...facet.domains],
      rationale: `Refinement ${retryIndex + 1} for low-coverage ${facet.facet} facet (${topic})`,
    };
  });
}
