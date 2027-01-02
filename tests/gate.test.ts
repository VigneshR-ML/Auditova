import { describe, expect, it } from 'vitest';
import { heuristicGateAxes, gradeDocument } from '@/lib/research/gate';
import type { IdeaBrief, RetrievalFacet } from '@/lib/types';

const brief: IdeaBrief = {
  icp: 'Independent veterinary clinic owners',
  problem: 'They reconcile payments and invoices manually in spreadsheets.',
  current_workaround: 'Spreadsheets and manual bookkeeping',
  solution: 'A reconciliation and month-end reporting SaaS',
  pricing: '$199 per clinic per month',
  competitors: [],
  distribution: 'Direct outreach to clinic owners',
  key_claims: [],
  risks: [],
  stage: 'idea',
  geography: 'United States',
  founder_advantage: 'Experience running a veterinary clinic',
  unresolved: [],
  generated_from: 'grill',
};

const facet: RetrievalFacet = {
  id: 'pain',
  facet: 'pain',
  query: 'veterinary clinic payment reconciliation complaints OR workaround',
  domains: ['reddit.com', 'ycombinator.com'],
};

describe('strict evidence relevance gate', () => {
  it('rejects generic pricing evidence with no ICP overlap', async () => {
    const result = await gradeDocument({
      brief,
      facet,
      doc: {
        title: 'Software pricing guide for small businesses',
        url: 'https://example.com/pricing',
        source: 'exa',
        content: 'Subscriptions cost $199 per month and many businesses compare alternatives before buying software.',
      },
      full_scrape: true,
      llm: null,
    });
    expect(result.grader).toBe('heuristic');
    expect(result.passed).toBe(false);
    expect(result.confidence).toBeLessThan(0.7);
  });

  it('keeps concrete evidence that names the buyer and problem', async () => {
    const result = await gradeDocument({
      brief,
      facet,
      doc: {
        title: 'Veterinary clinic owners discuss payment reconciliation',
        url: 'https://example.com/vets',
        source: 'exa',
        content:
          'Independent veterinary clinic owners describe reconciling insurance payments and invoices in spreadsheets every month. Several report paying bookkeepers, call the process painful, and compare software alternatives priced at $199 per month. The owners say the manual workflow causes missed charges, delays month-end reporting, and forces staff to repeat the same reconciliation work across insurance payments and invoices.',
      },
      full_scrape: true,
      llm: null,
    });
    expect(result.grader).toBe('heuristic');
    expect(result.passed).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.7);
  });

  it('exposes the audience score used for the hard mismatch rule', () => {
    const axes = heuristicGateAxes({
      brief,
      facet,
      doc: {
        title: 'Pharmacy pricing and insurance complaints',
        url: 'https://example.com/pharmacy',
        source: 'exa',
        content: 'Pharmacists discuss generic drug prices and insurance coverage.',
      },
    });
    expect(axes.icp).toBeLessThan(0.2);
  });
});
