import { describe, expect, it } from 'vitest';
import { MIN_DOC_RELEVANCE, isOnTopic, relevanceBreakdown, relevanceFor } from '@/lib/research/relevance';
import { keywordRegex, keywordStem, mentionsKeyword } from '@/lib/utils/text';

const KEYWORDS = [
  'automated',
  'bookkeeping',
  'reconciliation',
  'independent',
  'dental',
  'clinics',
  'reconcile',
  'insurance',
  'payments',
  'clinic',
  'ledgers',
  'spreadsheets',
];

describe('keyword stemming', () => {
  it('shares stems across common inflections', () => {
    expect(keywordStem('bookkeeping')).toBe('bookkee');
    expect(keywordStem('reconciliation')).toBe(keywordStem('reconcile'));
    expect(keywordStem('automated')).toBe(keywordStem('automation'));
    expect(keywordStem('clinics')).toBe(keywordStem('clinic'));
    expect(keywordStem('payments')).toBe(keywordStem('payment'));
    expect(keywordStem('spreadsheets')).toBe(keywordStem('spreadsheet'));
  });

  it('matches only at word boundaries', () => {
    expect(mentionsKeyword('He ran an accidental errand', 'dental')).toBe(false);
    expect(mentionsKeyword('microdental labs', 'dental')).toBe(false);
    expect(mentionsKeyword('Independent dental clinics', 'dental')).toBe(true);
    expect(mentionsKeyword('a bookkeeping tool', 'bookkeeping')).toBe(true);
    expect(mentionsKeyword('the book club met', 'bookkeeping')).toBe(false);
    expect(keywordRegex('dental').test('DENTAL')).toBe(true);
  });
});

describe('relevance scoring', () => {
  const score = (source: string, title: string, content: string) =>
    relevanceBreakdown(KEYWORDS, { source, title, content }).score;

  it('keeps a Show HN bookkeeping launch', () => {
    const s = score(
      'hn',
      'Show HN: Winstwaker – automated bookkeeping with a real accountant attached',
      'Hi HN, I built Winstwaker because automated bookkeeping tools give you software without a human to ask. Automated bookkeeping plus a real accountant.',
    );
    expect(s).toBeGreaterThanOrEqual(MIN_DOC_RELEVANCE);
    expect(s).toBeGreaterThan(0.45);
  });

  it('rejects a Bitcoin comment that mentions bookkeeping once in passing', () => {
    const s = score(
      'hn',
      'Comment on: What I Think of Bitcoin',
      "The idea of being able to create custom ledgers with tokens on the chain for bookkeeping that's maintained by an independent third party seems useful, as does the idea of smart contracts (dynamically & automatically executed transactions).",
    );
    expect(s).toBeLessThan(MIN_DOC_RELEVANCE);
  });

  it('rejects an unrelated prosecutor comment and a Rust thread', () => {
    expect(
      score(
        'hn',
        'Comment on: Woman allegedly impersonated prosecutor',
        'The usual way to fix these things is to ensure there are multiple independent barriers to fraud. Double entry bookkeeping is another.',
      ),
    ).toBeLessThan(MIN_DOC_RELEVANCE);
    expect(
      score(
        'hn',
        "Comment on: Flattening Rust's learning curve",
        'I picked up Rust and had a handful of frustrating moments with the borrow checker, but automation helped.',
      ),
    ).toBeLessThan(MIN_DOC_RELEVANCE);
  });

  it('counts repeated domain terms in the body and ranks them above a single mention', () => {
    const weak = score('github', 'someone/repo', 'A bookkeeping repo.');
    const strong = score(
      'github',
      'someone/ledger',
      'Automated bookkeeping and reconciliation for small businesses. Reconcile accounts and export ledgers.',
    );
    expect(weak).toBeLessThan(MIN_DOC_RELEVANCE);
    expect(strong).toBeGreaterThan(MIN_DOC_RELEVANCE);
    expect(strong).toBeGreaterThan(weak);
  });

  it('gives title matches more weight than body mentions', () => {
    const titleOnly = score('hn', 'Automated bookkeeping launch', 'A short description.');
    const bodyOnly = score('hn', 'A launch', 'A short description about automated bookkeeping.');
    expect(titleOnly).toBeGreaterThan(bodyOnly);
  });

  it('treats founder-submitted links as always on topic', () => {
    expect(relevanceFor({ source: 'user_link', title: 'About us', content: 'x' }, KEYWORDS)).toBe(0.5);
    expect(isOnTopic({ source: 'user_link', relevance: 0.01 })).toBe(true);
    expect(isOnTopic({ source: 'hn', relevance: MIN_DOC_RELEVANCE - 0.001 })).toBe(false);
    expect(isOnTopic({ source: 'hn', relevance: MIN_DOC_RELEVANCE })).toBe(true);
  });

  it('penalises HN comments relative to stories with the same words', () => {
    const text = 'Automated bookkeeping for dental clinics.';
    const comment = score('hn', 'Comment on: Practice management', text);
    const story = score('hn', 'Practice management', text);
    expect(story - comment).toBeCloseTo(0.1, 5);
  });
});
