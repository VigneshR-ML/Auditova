// Document relevance scoring. Decides whether a retrieved document is on-topic
// for the case and ranks the dossier. The score is a transparent weighted
// rubric over stemmed, word-boundary keyword matches — never a semantic guess.
//
//   base                                    0.10
//   each distinct core keyword in the title  +0.18
//   each generic modifier in the title       +0.05
//   each distinct core keyword in the body   +0.10
//   extra repeats of a core keyword (max 4)  +0.04 each
//   each generic modifier in the body        +0.02
//   Hacker News comment ("Comment on: …")    −0.10
//
// "Core" keywords are the filing's domain words (bookkeeping, dental, …).
// Modifiers are generic adjectives such as "automated" or "independent": they
// help a little, but a comment that merely says "bookkeeping" once in a thread
// about Bitcoin should not outrank a Show HN launch of a bookkeeping tool.

import { keywordRegex } from '@/lib/utils/text';

/** Below this relevance a retrieved document is treated as noise and never cited. */
export const MIN_DOC_RELEVANCE = 0.25;

/** Generic modifiers: relevant in combination with a domain word, weak evidence on their own. */
export const MODIFIER_KEYWORDS = new Set([
  'automated', 'automatic', 'independent', 'simple', 'simply', 'smart', 'modern', 'better', 'easy',
  'easier', 'fast', 'free', 'online', 'digital', 'personal', 'small', 'large', 'local', 'new', 'best',
  'top', 'custom', 'complete', 'ultimate', 'advanced', 'powerful', 'efficient', 'secure', 'private',
  'professional', 'affordable', 'instant', 'managed', 'real', 'quick', 'based', 'powered', 'open',
  'source', 'software', 'platform', 'tool', 'tools', 'app', 'service', 'services',
]);

export interface RelevanceDoc {
  source: string;
  title: string;
  content: string;
}

export interface RelevanceBreakdown {
  score: number;
  titleCore: string[];
  titleModifiers: string[];
  bodyCore: string[];
  bodyModifiers: string[];
  extraCoreHits: number;
  commentPenalty: boolean;
}

const countRe = (keyword: string): RegExp => new RegExp(keywordRegex(keyword).source, 'gi');

/** Score a single document against the filing's keywords. Pure and deterministic. */
export function relevanceBreakdown(keywords: string[], doc: RelevanceDoc): RelevanceBreakdown {
  const titleCore: string[] = [];
  const titleModifiers: string[] = [];
  const bodyCore: string[] = [];
  const bodyModifiers: string[] = [];
  let extraCoreHits = 0;

  for (const keyword of keywords) {
    const isModifier = MODIFIER_KEYWORDS.has(keyword.toLowerCase());
    const re = countRe(keyword);
    const inTitle = (doc.title.match(re) ?? []).length;
    const inBody = (doc.content.match(re) ?? []).length;
    if (inTitle > 0) (isModifier ? titleModifiers : titleCore).push(keyword);
    if (inBody > 0) {
      if (isModifier) {
        bodyModifiers.push(keyword);
      } else {
        bodyCore.push(keyword);
        extraCoreHits += Math.min(3, inBody - 1);
      }
    }
  }
  extraCoreHits = Math.min(4, extraCoreHits);
  const isComment = doc.source === 'hn' && /^Comment on:/i.test(doc.title);

  let raw =
    0.1 +
    0.18 * titleCore.length +
    0.05 * titleModifiers.length +
    0.1 * bodyCore.length +
    0.04 * extraCoreHits +
    0.02 * bodyModifiers.length;
  if (isComment) raw -= 0.1;
  const score = Math.min(1, Math.max(0, Math.round(raw * 1000) / 1000));
  return { score, titleCore, titleModifiers, bodyCore, bodyModifiers, extraCoreHits, commentPenalty: isComment };
}

/**
 * Score a document against a filing's keyword list. User-submitted links are
 * part of the filing and always score at least 0.5.
 */
export function relevanceFor(doc: RelevanceDoc, keywords: string[]): number {
  if (doc.source === 'user_link') return 0.5;
  return relevanceBreakdown(keywords, doc).score;
}

export function isOnTopic(doc: { source: string; relevance?: number }): boolean {
  return doc.source === 'user_link' || (doc.relevance ?? 0) >= MIN_DOC_RELEVANCE;
}
