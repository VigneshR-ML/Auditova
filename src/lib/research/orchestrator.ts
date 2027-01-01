// Query planning + stage-level research orchestration. Each stage maps to one
// resumable pipeline step so a slow or rate-limited source can never sink the
// whole hearing.

import type { CaseInput, RunBudget, RunUsage, SourceStatus } from '@/lib/types';
import { cleanText } from '@/lib/utils/text';
import {
  SOURCE_LABELS,
  detectWebProvider,
  fetchProductHuntFeed,
  fetchUserLink,
  filterProductHunt,
  redditConfigured,
  searchArxiv,
  searchGitHub,
  searchHn,
  searchPullPush,
  searchReddit,
  searchWeb,
  searchWikipedia,
  type ResearchDoc,
} from './adapters';

export type QueryKind = 'pain' | 'competitor' | 'pricing' | 'demand' | 'market' | 'general';

export interface ResearchQuery {
  q: string;
  kind: QueryKind;
}

export interface QueryPlan {
  keywords: string[];
  web: ResearchQuery[];
  community: ResearchQuery[];
  builders: ResearchQuery[];
  wiki: string[];
  arxiv: string[];
  producthunt: boolean;
  userLinks: string[];
  total: number;
}

const STOPWORDS = new Set(
  `a an the and or but if then than that this these those of to in on for with without from by at as is are was were be been being it its it's their there here they them we our us you your i my me he she his her not no yes do does did done have has had having can could should would will just about into over under again more most some such only own same so too very s t don now up down out off why how what when where which who whom while because before after above below between through during until against among across per via etc using use used helps help helping make makes making made build builds building built create creates creating created get gets getting got run runs running powered based simple simply easier easy better best new next like unlike etc hand hands day days week weeks month months year years time times take takes taking took give gives giving gave want wants wanted need needs needed look looks looking let lets put puts thing things way ways lot lots really actually still even ever never always often usually quite pretty very`
    .split(/\s+/)
    .filter(Boolean),
);

export function extractKeywords(...texts: (string | null | undefined)[]): string[] {
  const joined = texts.filter(Boolean).join(' ').toLowerCase();
  const tokens = joined.match(/[a-z][a-z0-9+#.-]{2,}/g) ?? [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of tokens) {
    const token = raw.replace(/[.\-]+$/g, '');
    if (token.length < 3 || STOPWORDS.has(token)) continue;
    if (seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

function compact(input: string, max: number): string {
  return cleanText(input).replace(/[^\p{L}\p{N}\s'"$%.,+-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Build the bounded research plan for a plan tier. */
export function buildQueryPlan(c: CaseInput, budgetQueries: number): QueryPlan {
  const budget = Math.max(1, Math.trunc(budgetQueries));
  // Search engines reward concise phrases, not full sentences. Keywords are
  // ordered by where they first appear (one-liner, description, customer).
  const title = compact(c.title, 80);
  const one = compact(c.one_liner, 140) || title;
  const k = extractKeywords(c.one_liner, c.description, c.customer, c.title).slice(0, 16);
  const keywords = k.length > 0 ? k : ['startup', 'software'];
  const subject = keywords.slice(0, 2).join(' ');
  const category = keywords.slice(0, 3).join(' ');
  // Buyer keywords drop generic leading adjectives ("independent", "small")
  // so the query builder reaches the domain nouns: "dental clinic", not
  // "independent dental".
  const BUYER_NOISE = new Set([
    'independent', 'small', 'large', 'local', 'busy', 'modern', 'young', 'solo', 'new', 'growing',
    'established', 'medium', 'sized', 'typical', 'average', 'every', 'other',
  ]);
  const customerKws = extractKeywords(c.customer).filter((k) => !BUYER_NOISE.has(k));
  const buyer = customerKws.slice(0, 2).join(' ') || compact(c.customer, 40) || 'target users';
  const buyerLead = customerKws[0] ?? '';
  const second = keywords[1] ?? keywords[0] ?? 'startup';

  const communityAll: ResearchQuery[] = [
    { q: subject, kind: 'pain' },
    { q: buyerLead ? `${buyerLead} ${second}` : '', kind: 'pain' },
    { q: `${subject} alternative`, kind: 'competitor' },
    { q: `${second} pricing`, kind: 'pricing' },
    { q: `Ask HN ${second}`, kind: 'general' },
    { q: `Show HN ${second}`, kind: 'demand' },
    { q: `${subject} recommendations`, kind: 'general' },
    { q: buyer, kind: 'general' },
  ];
  const seenQ = new Set<string>();
  const community = communityAll.filter((x) => {
    const q = x.q.trim().toLowerCase();
    if (q.length <= 2 || seenQ.has(q)) return false;
    seenQ.add(q);
    return true;
  });

  const webAll: ResearchQuery[] = [
    { q: compact(one, 140), kind: 'pain' },
    { q: `${subject} software`, kind: 'competitor' },
    { q: `${subject} alternatives`, kind: 'competitor' },
    { q: `${second} pricing`, kind: 'pricing' },
    { q: `${buyer} ${second}`, kind: 'general' },
    { q: `${second} market size`, kind: 'market' },
    { q: `${second} market growth funding`, kind: 'market' },
    { q: `${subject} competitors comparison`, kind: 'competitor' },
    { q: `${second} reviews`, kind: 'general' },
    { q: `${buyer} ${second} survey report`, kind: 'market' },
  ];
  const webSeen = new Set<string>();
  const web = webAll.filter((x) => {
    const q = x.q.trim().toLowerCase();
    if (q.length <= 4 || webSeen.has(q)) return false;
    webSeen.add(q);
    return true;
  });

  const buildersAll: ResearchQuery[] = [
    { q: subject, kind: 'competitor' },
    { q: `${subject} open source`, kind: 'competitor' },
    { q: `awesome ${second}`, kind: 'general' },
    { q: `${subject} tool`, kind: 'competitor' },
    { q: `${subject} api`, kind: 'competitor' },
  ];
  const builders = buildersAll.filter((x) => x.q.trim().length > 3);

  const plan: QueryPlan = {
    keywords,
    web: [],
    community: [],
    builders: [],
    wiki: [],
    arxiv: [],
    producthunt: false,
    userLinks: (c.links ?? []).filter((u) => typeof u === 'string' && u.trim().length > 0).slice(0, 5),
    total: 0,
  };

  let slots = budget;
  const allowWeb = detectWebProvider() !== null;

  if (slots >= 4) {
    plan.wiki.push(subject);
    slots -= 1;
  }
  if (slots >= 12 && buyer && buyer.toLowerCase() !== subject.toLowerCase()) {
    plan.wiki.push(buyer);
    slots -= 1;
  }
  if (slots >= 6) {
    plan.producthunt = true;
    slots -= 1;
  }
  if (slots >= 10) {
    plan.arxiv.push(category || subject);
    slots -= 1;
  }

  let webN = 0;
  let commN = 0;
  let buildN = 0;
  if (allowWeb) {
    webN = Math.min(web.length, Math.max(1, Math.floor(slots * 0.45)));
    commN = Math.min(community.length, Math.floor(slots * 0.35));
    buildN = Math.min(builders.length, Math.max(1, slots - webN - commN));
    let left = slots - webN - commN - buildN;
    if (left > 0) {
      const addC = Math.min(left, community.length - commN);
      commN += addC;
      left -= addC;
      const addW = Math.min(left, web.length - webN);
      webN += addW;
      left -= addW;
      buildN += Math.min(left, builders.length - buildN);
    }
  } else {
    commN = Math.min(community.length, Math.max(1, Math.floor(slots * 0.6)));
    buildN = Math.min(builders.length, slots - commN);
    let left = slots - commN - buildN;
    const addC = Math.min(left, community.length - commN);
    commN += addC;
    left -= addC;
    buildN += Math.min(left, builders.length - buildN);
  }

  plan.web = web.slice(0, webN);
  plan.community = community.slice(0, commN);
  plan.builders = builders.slice(0, buildN);
  plan.total = plan.web.length + plan.community.length + plan.builders.length + plan.wiki.length + plan.arxiv.length + (plan.producthunt ? 1 : 0);
  return plan;
}

export interface ResearchStageResult {
  statuses: SourceStatus[];
  saved: number;
  queriesUsed: number;
}

export interface ResearchStageContext {
  caseInput: CaseInput;
  plan: QueryPlan;
  usage: RunUsage;
  saveDocs: (docs: ResearchDoc[]) => Promise<number>;
}

function countUnique(docs: ResearchDoc[]): ResearchDoc[] {
  const seen = new Set<string>();
  const out: ResearchDoc[] = [];
  for (const d of docs) {
    if (seen.has(d.url)) continue;
    seen.add(d.url);
    out.push(d);
  }
  return out;
}

function errorSummary(errors: (string | undefined)[]): string | undefined {
  const list = errors.filter((e): e is string => Boolean(e));
  if (list.length === 0) return undefined;
  const first = list[0]!;
  return `${list.length} request${list.length > 1 ? 's' : ''} failed: ${first.slice(0, 120)}`;
}

async function saveAndCount(save: (docs: ResearchDoc[]) => Promise<number>, docs: ResearchDoc[]): Promise<number> {
  if (docs.length === 0) return 0;
  return save(docs);
}

// ── Stage 1: communities (HN, Reddit, Product Hunt) ──────────────────────────

export async function runCommunityResearch(ctx: ResearchStageContext): Promise<ResearchStageResult> {
  const { plan } = ctx;
  const statuses: SourceStatus[] = [];
  const docs: ResearchDoc[] = [];
  let queriesUsed = 0;
  const timeout = Number(process.env.RESEARCH_TIMEOUT_MS) || 12_000;

  const hnQueries = plan.community.slice(0, 5);
  if (hnQueries.length > 0) {
    const settled = await Promise.all(
      hnQueries.map(async (query) => {
        const r = await withTimeout(searchHn(query.q, 5), timeout + 2000);
        return { query, ...r };
      }),
    );
    const hnDocs = settled.flatMap((r) => r.docs.map((d) => ({ ...d, query: r.query.q, kind: d.kind ?? r.query.kind })));
    docs.push(...hnDocs);
    queriesUsed += hnQueries.length;
    const errs = settled.map((r) => r.error);
    const failed = errs.filter(Boolean).length;
    statuses.push({
      id: 'hn',
      label: SOURCE_LABELS.hn!,
      count: hnDocs.length,
      status: hnDocs.length > 0 ? 'ok' : failed === hnQueries.length ? 'error' : 'empty',
      note: failed > 0 ? errorSummary(errs) : `${hnQueries.length} queries`,
    });
  }

  if (redditConfigured()) {
    const rq = plan.community.slice(0, 4);
    const settled = await Promise.all(
      rq.map(async (query) => ({ query, ...(await withTimeout(searchReddit(query.q, 5), timeout + 2000)) })),
    );
    const rDocs = settled.flatMap((r) => r.docs.map((d) => ({ ...d, query: r.query.q, kind: 'pain_point' })));
    docs.push(...rDocs);
    queriesUsed += rq.length;
    const failed = settled.filter((r) => r.error).length;
    statuses.push({
      id: 'reddit',
      label: SOURCE_LABELS.reddit!,
      count: rDocs.length,
      status: rDocs.length > 0 ? 'ok' : failed === rq.length ? 'error' : 'empty',
      note: failed > 0 ? errorSummary(settled.map((r) => r.error)) : `${rq.length} queries`,
    });
  } else if (process.env.PULLPUSH_ENABLED === 'true') {
    const rq = plan.community.slice(0, 2);
    const settled = await Promise.all(rq.map(async (query) => ({ query, ...(await withTimeout(searchPullPush(query.q, 5), timeout + 2000)) })));
    const rDocs = settled.flatMap((r) => r.docs.map((d) => ({ ...d, query: r.query.q, kind: 'pain_point' })));
    docs.push(...rDocs);
    queriesUsed += rq.length;
    statuses.push({
      id: 'reddit_archive',
      label: SOURCE_LABELS.reddit_archive!,
      count: rDocs.length,
      status: rDocs.length > 0 ? 'ok' : settled.every((r) => r.error) ? 'error' : 'empty',
      note: errorSummary(settled.map((r) => r.error)) ?? 'PullPush archive fallback',
    });
  } else {
    statuses.push({
      id: 'reddit',
      label: SOURCE_LABELS.reddit!,
      count: 0,
      status: 'skipped',
      note: 'Reddit OAuth not configured (REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET). Hacker News still runs.',
    });
  }

  if (plan.producthunt) {
    const feed = await withTimeout(fetchProductHuntFeed(), timeout + 2000);
    const matched = feed.error ? [] : filterProductHunt(feed.docs, plan.keywords, 4);
    docs.push(...matched.map((d) => ({ ...d, query: 'Product Hunt feed', kind: 'competitor' })));
    queriesUsed += 1;
    statuses.push({
      id: 'producthunt',
      label: SOURCE_LABELS.producthunt!,
      count: matched.length,
      status: matched.length > 0 ? 'ok' : feed.error ? 'error' : 'empty',
      note: feed.error ?? (feed.docs.length > 0 ? `${matched.length} matching launches from the latest feed` : 'Feed returned no items'),
    });
  }

  const deduped = countUnique(docs);
  const saved = await saveAndCount(ctx.saveDocs, deduped);
  ctx.usage.queries = (ctx.usage.queries ?? 0) + queriesUsed;
  return { statuses, saved, queriesUsed };
}

// ── Stage 2: open web (search API + Wikipedia + arXiv) ───────────────────────

export async function runWebResearch(ctx: ResearchStageContext): Promise<ResearchStageResult> {
  const { plan } = ctx;
  const statuses: SourceStatus[] = [];
  const docs: ResearchDoc[] = [];
  let queriesUsed = 0;
  const timeout = Number(process.env.RESEARCH_TIMEOUT_MS) || 12_000;

  const provider = detectWebProvider();
  if (provider && plan.web.length > 0) {
    const settled = await Promise.all(
      plan.web.map(async (query) => ({ query, ...(await withTimeout(searchWeb(query.q, 4, query.kind), timeout + 2000)) })),
    );
    const wDocs = settled.flatMap((r) => r.docs.map((d) => ({ ...d, query: r.query.q, kind: r.query.kind })));
    docs.push(...wDocs);
    queriesUsed += plan.web.length;
    const errs = settled.map((r) => r.error);
    const failed = errs.filter(Boolean).length;
    statuses.push({
      id: provider,
      label: SOURCE_LABELS[provider]!,
      count: wDocs.length,
      status: wDocs.length > 0 ? 'ok' : failed === settled.length ? 'error' : 'empty',
      note: failed > 0 ? errorSummary(errs) : `${plan.web.length} queries`,
    });
  } else {
    statuses.push({
      id: 'web',
      label: 'Web search (Exa / Tavily / Brave / Serper)',
      count: 0,
      status: 'skipped',
      note: provider
        ? 'No web queries allocated for this plan.'
        : 'No search API key configured. Add EXA_API_KEY (or TAVILY_API_KEY, BRAVE_SEARCH_API_KEY, SERPER_API_KEY) for open-web evidence.',
    });
  }

  if (plan.wiki.length > 0) {
    const queries = plan.wiki.slice(0, 2);
    const settled = await Promise.all(
      queries.map(async (q) => ({ q, ...(await withTimeout(searchWikipedia(q), timeout + 2000)) })),
    );
    const wDocs = settled.flatMap((r) => r.docs.map((d) => ({ ...d, query: r.q, kind: 'market_signal' })));
    docs.push(...wDocs);
    queriesUsed += queries.length;
    const errs = settled.map((r) => r.error);
    const failed = errs.filter(Boolean).length;
    statuses.push({
      id: 'wikipedia',
      label: SOURCE_LABELS.wikipedia!,
      count: wDocs.length,
      status: wDocs.length > 0 ? 'ok' : failed === settled.length ? 'error' : 'empty',
      note: failed > 0 ? errorSummary(errs) : `Queries: ${queries.join(', ')}`,
    });
  }

  if (plan.arxiv.length > 0) {
    const q = plan.arxiv[0]!;
    const r = await withTimeout(searchArxiv(q, 3), timeout + 2000);
    const aDocs = r.docs.map((d) => ({ ...d, query: q, kind: 'market_signal' }));
    docs.push(...aDocs);
    queriesUsed += 1;
    statuses.push({
      id: 'arxiv',
      label: SOURCE_LABELS.arxiv!,
      count: aDocs.length,
      status: aDocs.length > 0 ? 'ok' : r.error ? 'error' : 'empty',
      note: r.error ?? 'Research abstracts',
    });
  }

  const deduped = countUnique(docs);
  const saved = await saveAndCount(ctx.saveDocs, deduped);
  ctx.usage.queries = (ctx.usage.queries ?? 0) + queriesUsed;
  return { statuses, saved, queriesUsed };
}

// ── Stage 3: builders (GitHub + user links) ──────────────────────────────────

export async function runBuilderResearch(ctx: ResearchStageContext): Promise<ResearchStageResult> {
  const { plan } = ctx;
  const statuses: SourceStatus[] = [];
  const docs: ResearchDoc[] = [];
  let queriesUsed = 0;
  const timeout = Number(process.env.RESEARCH_TIMEOUT_MS) || 12_000;

  const ghQueries = plan.builders.slice(0, 4);
  if (ghQueries.length > 0) {
    const settled = await Promise.all(
      ghQueries.map(async (query) => ({ query, ...(await withTimeout(searchGitHub(query.q, 4), timeout + 2000)) })),
    );
    const gDocs = settled.flatMap((r) => r.docs.map((d) => ({ ...d, query: r.query.q, kind: 'competitor' })));
    docs.push(...gDocs);
    queriesUsed += ghQueries.length;
    const errs = settled.map((r) => r.error);
    const failed = errs.filter(Boolean).length;
    statuses.push({
      id: 'github',
      label: SOURCE_LABELS.github!,
      count: gDocs.length,
      status: gDocs.length > 0 ? 'ok' : failed === settled.length ? 'error' : 'empty',
      note: failed > 0 ? errorSummary(errs) : `${ghQueries.length} repository searches`,
    });
  }

  if (plan.userLinks.length > 0) {
    const settled = await Promise.all(plan.userLinks.map(async (url) => withTimeout(fetchUserLink(url), timeout + 2000)));
    const linkDocs = settled.map((r) => r.doc).filter((d): d is ResearchDoc => Boolean(d));
    docs.push(...linkDocs.map((d) => ({ ...d, query: 'user-supplied link' })));
    const errs = settled.map((r) => r.error);
    statuses.push({
      id: 'user_link',
      label: SOURCE_LABELS.user_link!,
      count: linkDocs.length,
      status: linkDocs.length > 0 ? 'ok' : errs.some(Boolean) ? 'error' : 'empty',
      note: errs.some(Boolean) ? errorSummary(errs) : `${linkDocs.length} of ${plan.userLinks.length} links fetched`,
    });
  }

  const deduped = countUnique(docs);
  const saved = await saveAndCount(ctx.saveDocs, deduped);
  ctx.usage.queries = (ctx.usage.queries ?? 0) + queriesUsed;
  return { statuses, saved, queriesUsed };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Adapter timed out after ${ms}ms`)), ms);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Merge new statuses into the persisted list (later runs replace earlier entries per source). */
export function mergeSourceStatuses(existing: SourceStatus[], incoming: SourceStatus[]): SourceStatus[] {
  const map = new Map<string, SourceStatus>();
  for (const s of existing) map.set(s.id, s);
  for (const s of incoming) map.set(s.id, s);
  return Array.from(map.values());
}

export function planQueryCount(plan: QueryPlan): number {
  return plan.total;
}

export function budgetForQueries(_budget: RunBudget): number {
  return _budget.queries;
}
