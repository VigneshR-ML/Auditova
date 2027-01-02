import type { PlanId } from './types';

export interface PlanLimits {
  id: PlanId;
  name: string;
  tagline: string;
  priceMonthly: number;
  auditsPerMonth: number;
  maxActiveCases: number;
  maxLinks: number;
  queries: number;
  maxEvidence: number;
  /** Cross-examination rounds after opening statements. All plans get opening statements. */
  debateRounds: number;
  maxLlmCalls: number;
  exports: boolean;
  shareLinks: boolean;
  priority: boolean;
  notesLimit: number;
  highlights: string[];
}

function price(fallback: number, raw: string | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export const PLANS: Record<PlanId, PlanLimits> = {
  free: {
    id: 'free',
    name: 'Free',
    tagline: 'Put one idea on the stand.',
    priceMonthly: 0,
    auditsPerMonth: 1,
    maxActiveCases: 2,
    maxLinks: 3,
    queries: 8,
    maxEvidence: 30,
    debateRounds: 1,
    maxLlmCalls: 34,
    exports: false,
    shareLinks: false,
    priority: false,
    notesLimit: 3000,
    highlights: [
      '1 limited hearing per month',
      '14-dimension weighted scorecard',
      'Opening statements + 1 cross-examination round',
      'Citation-faithfulness guard on every claim',
      'Keyless public sources (HN, GitHub, Wikipedia, arXiv, Product Hunt)',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'For founders shipping or raising.',
    priceMonthly: price(19, process.env.NEXT_PUBLIC_PRICE_PRO),
    auditsPerMonth: 5,
    maxActiveCases: 25,
    maxLinks: 10,
    queries: 20,
    maxEvidence: 70,
    debateRounds: 2,
    maxLlmCalls: 60,
    exports: true,
    shareLinks: true,
    priority: false,
    notesLimit: 8000,
    highlights: [
      '5 full hearings per month',
      'Deeper evidence dossiers (up to 70 sources)',
      '2 cross-examination rounds',
      'Verifiable Evidence Envelope exports (JSON + CSV)',
      'Private read-only share links',
      'Up to 10 links & 8,000 characters of supporting notes',
    ],
  },
  ultra: {
    id: 'ultra',
    name: 'Ultra',
    tagline: 'For funds, studios and serial founders.',
    priceMonthly: price(39, process.env.NEXT_PUBLIC_PRICE_ULTRA),
    auditsPerMonth: 15,
    maxActiveCases: 200,
    maxLinks: 25,
    queries: 40,
    maxEvidence: 130,
    debateRounds: 3,
    maxLlmCalls: 95,
    exports: true,
    shareLinks: true,
    priority: true,
    notesLimit: 20000,
    highlights: [
      '15 full hearings per month',
      'Maximum evidence depth (up to 130 sources, 40 queries)',
      '3 cross-examination rounds',
      'Priority hearing queue',
      'Everything in Pro',
      'Up to 25 links & 20,000 characters of supporting notes',
    ],
  },
};

export const PLAN_ORDER: PlanId[] = ['free', 'pro', 'ultra'];

export function isPlanId(value: unknown): value is PlanId {
  return value === 'free' || value === 'pro' || value === 'ultra';
}

export function getPlan(id: PlanId | string | null | undefined): PlanLimits {
  return PLANS[isPlanId(id) ? id : 'free'];
}

export function formatPrice(amount: number): string {
  return amount === 0 ? '$0' : `$${amount}`;
}
