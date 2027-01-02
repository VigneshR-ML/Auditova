// Domain-scoped discovery search. With a search API key (Exa, Tavily, Brave or
// Serper) each facet runs with hard domain scoping (includeDomains /
// include_domains / site: operators) and results are re-checked against the
// facet's allowed domains. Without any key, keyless domain sources (Hacker
// News Algolia, Reddit OAuth / PullPush, Product Hunt, GitHub, Wikipedia,
// arXiv, PubMed) substitute per facet — labelled honestly in the audit.

import type { RetrievalFacet } from '@/lib/types';
import { cleanText, stripHtml, truncate } from '@/lib/utils/text';
import { canonicalUrl, safeUrl } from '@/lib/utils/url';
import {
  SOURCE_LABELS,
  detectWebProvider,
  fetchProductHuntFeed,
  filterProductHunt,
  providerKey,
  redditConfigured,
  searchArxiv,
  searchGitHub,
  searchHn,
  searchPubMed,
  searchPullPush,
  searchReddit,
  searchWikipedia,
  type ResearchDoc,
  type WebProvider,
} from './adapters';
import { extractKeywords } from './orchestrator';
import { PUBMED_DOMAIN } from './facets';

export type { WebProvider };

export interface DiscoveryHit {
  facet_id: string;
  facet_kind: RetrievalFacet['facet'];
  source: string;
  source_label: string;
  url: string;
  canonical_url?: string;
  title: string;
  author?: string | null;
  published_at?: string | null;
  content_hint?: string;
  /** Full text returned directly by a keyless API (hn/reddit/arxiv/wikipedia/pubmed). */
  full_content?: string;
  metadata?: Record<string, unknown>;
}

export interface BackendOutcome {
  id: string;
  label: string;
  count: number;
  error?: string;
  skipped?: boolean;
  note?: string;
}

export interface ScopedSearchResult {
  hits: DiscoveryHit[];
  providers: string[];
  outcomes: BackendOutcome[];
}

/** Keyless sources whose API responses carry genuine document text. */
const FULL_API_SOURCES = new Set(['hn', 'reddit', 'reddit_archive', 'arxiv', 'wikipedia', 'pubmed']);
const FULL_API_MIN_CHARS = 200;
const FULL_API_MAX_CHARS = 12_000;

function searchTimeoutMs(): number {
  const n = Number(process.env.RESEARCH_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 2000 ? Math.min(n, 25_000) : 12_000;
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

async function fetchJson(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<any> {
  const { timeoutMs: t, ...rest } = init;
  const res = await fetch(url, {
    ...rest,
    headers: { accept: 'application/json', 'user-agent': 'AuditovaBot/1.0 (+https://auditova.app)', ...(rest.headers ?? {}) },
    signal: AbortSignal.timeout(t ?? searchTimeoutMs()),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 160)}`);
  }
  return res.json();
}

/** True when a URL's host is inside one of the facet's allowed domains. */
export function hostAllowed(rawUrl: string, domains: string[]): boolean {
  const u = safeUrl(rawUrl);
  if (!u) return false;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  return domains.some((domain) => {
    const d = domain.toLowerCase();
    return host === d || host.endsWith(`.${d}`);
  });
}

/** Build a site:-scoped query for providers without an includeDomains field. */
export function scopedQuery(query: string, domains: string[]): string {
  if (domains.length === 0) return query;
  const scope = domains.map((d) => `site:${d}`).join(' OR ');
  const base = query.length > 120 ? query.slice(0, 120).replace(/\s+\S*$/, '') : query;
  const full = `${base} (${scope})`;
  return full.length > 400 ? `${full.slice(0, 399).trimEnd()})` : full;
}

interface RawProviderHit {
  url: string;
  title: string;
  hint?: string;
  published_at?: string | null;
  author?: string | null;
  metadata?: Record<string, unknown>;
}

async function providerSearch(
  provider: WebProvider,
  facet: RetrievalFacet,
  limit: number,
  searchType: 'lite' | 'auto' = 'auto',
): Promise<ScopedSearchResult> {
  const key = providerKey(provider);
  const label = SOURCE_LABELS[provider] ?? provider;
  if (!key) {
    return { hits: [], providers: [], outcomes: [{ id: provider, label, count: 0, error: 'API key missing' }] };
  }
  const t = searchTimeoutMs();
  const count = Math.min(Math.max(limit, 4), 10);
  const domains = facet.domains;
  try {
    let raw: RawProviderHit[] = [];
    if (provider === 'exa') {
      const json = (await fetchJson('https://api.exa.ai/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key },
        body: JSON.stringify({
          query: facet.query,
          numResults: count,
          type: searchType,
          objective: `Find public evidence for the ${facet.facet} facet of this validated idea. Rank primary sources, first-hand buyer reports, and named competitor or market evidence above generic summaries; exclude pages that only mention the topic without evidence. Extract concrete facts, prices, observed pain, and limitations. Facet rationale: ${facet.rationale}`,
          includeDomains: domains,
          contents: { highlights: true },
        }),
        timeoutMs: t,
      })) as {
        results?: { title?: string; url?: string; summary?: string; highlights?: string[]; text?: string; publishedDate?: string; author?: string }[];
      };
      raw = (json.results ?? []).map((r) => ({
        url: r.url ?? '',
        title: r.title ?? '',
        hint: r.summary || (r.highlights ?? []).join(' ') || r.text || '',
        published_at: r.publishedDate ?? null,
        author: r.author ?? null,
      }));
    } else if (provider === 'tavily') {
      const json = (await fetchJson('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          query: facet.query,
          max_results: count,
          search_depth: 'basic',
          topic: 'general',
          include_domains: domains,
        }),
        timeoutMs: t,
      })) as {
        results?: { title?: string; url?: string; content?: string; published_date?: string; score?: number }[];
      };
      raw = (json.results ?? []).map((r) => ({
        url: r.url ?? '',
        title: r.title ?? '',
        hint: r.content ?? '',
        published_at: r.published_date ?? null,
        metadata: typeof r.score === 'number' ? { score: r.score } : undefined,
      }));
    } else if (provider === 'brave') {
      const q = scopedQuery(facet.query, domains);
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=${count}`;
      const json = (await fetchJson(url, {
        headers: { 'x-subscription-token': key },
        timeoutMs: t,
      })) as {
        web?: { results?: { title?: string; url?: string; description?: string; age?: string; page_age?: string }[] };
      };
      raw = (json.web?.results ?? []).map((r) => ({
        url: r.url ?? '',
        title: r.title ?? '',
        hint: stripHtml(r.description ?? ''),
        published_at: r.page_age ?? r.age ?? null,
      }));
    } else {
      const q = scopedQuery(facet.query, domains);
      const json = (await fetchJson('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key },
        body: JSON.stringify({ q, num: count }),
        timeoutMs: t,
      })) as {
        organic?: { title?: string; link?: string; snippet?: string; date?: string }[];
      };
      raw = (json.organic ?? []).map((r) => ({
        url: r.link ?? '',
        title: r.title ?? '',
        hint: r.snippet ?? '',
        published_at: r.date ?? null,
      }));
    }

    // Enforce the domain scope even if a provider ignored its include-list.
    const seen = new Set<string>();
    const hits: DiscoveryHit[] = [];
    for (const hit of raw) {
      if (!hit.url || !hostAllowed(hit.url, domains)) continue;
      const canon = canonicalUrl(hit.url);
      if (seen.has(canon)) continue;
      seen.add(canon);
      hits.push({
        facet_id: facet.id,
        facet_kind: facet.facet,
        source: provider,
        source_label: label,
        url: hit.url,
        canonical_url: canon,
        title: cleanText(hit.title || hit.url).slice(0, 300),
        author: hit.author ?? null,
        published_at: hit.published_at ?? null,
        content_hint: hit.hint ? truncate(cleanText(hit.hint), 400) : undefined,
        metadata: hit.metadata,
      });
      if (hits.length >= limit) break;
    }
    return {
      hits,
      providers: [provider],
      outcomes: [{ id: provider, label, count: hits.length }],
    };
  } catch (err) {
    return {
      hits: [],
      providers: [provider],
      outcomes: [{ id: provider, label, count: 0, error: err instanceof Error ? err.message : String(err) }],
    };
  }
}

type KeylessSource = 'hn' | 'reddit' | 'pullpush' | 'producthunt' | 'github' | 'wikipedia' | 'arxiv' | 'pubmed';

function keylessSourcesFor(facet: RetrievalFacet): KeylessSource[] {
  const medical = facet.domains.includes(PUBMED_DOMAIN);
  switch (facet.facet) {
    case 'pain':
    case 'failure':
      return ['hn', 'reddit', 'pullpush'];
    case 'competitor':
      return ['hn', 'reddit', 'pullpush', 'producthunt', 'github'];
    case 'market':
      return medical ? ['wikipedia', 'arxiv', 'pubmed'] : ['wikipedia', 'arxiv'];
    case 'claim':
      return medical ? ['hn', 'reddit', 'pullpush', 'arxiv', 'pubmed'] : ['hn', 'reddit', 'pullpush', 'arxiv'];
  }
}

function docToHit(doc: ResearchDoc, facet: RetrievalFacet): DiscoveryHit {
  const content = doc.content || '';
  const isFullApi = FULL_API_SOURCES.has(doc.source) && content.trim().length >= FULL_API_MIN_CHARS;
  return {
    facet_id: facet.id,
    facet_kind: facet.facet,
    source: doc.source,
    source_label: doc.source_label,
    url: doc.url,
    canonical_url: canonicalUrl(doc.url),
    title: cleanText(doc.title || doc.url).slice(0, 300),
    author: doc.author ?? null,
    published_at: doc.published_at ?? null,
    content_hint: truncate(cleanText(doc.snippet || content), 400),
    ...(isFullApi ? { full_content: content.slice(0, FULL_API_MAX_CHARS) } : {}),
    ...(doc.metadata && Object.keys(doc.metadata).length > 0 ? { metadata: doc.metadata } : {}),
  };
}

function interleave<T>(lists: T[][], limit: number): T[] {
  const out: T[] = [];
  let index = 0;
  while (out.length < limit) {
    let added = false;
    for (const list of lists) {
      const item = list[index];
      if (item !== undefined) {
        out.push(item);
        added = true;
        if (out.length >= limit) break;
      }
    }
    if (!added) break;
    index += 1;
  }
  return out;
}

async function runKeylessSource(
  source: KeylessSource,
  facet: RetrievalFacet,
  timeout: number,
): Promise<{ source: KeylessSource; docs: ResearchDoc[]; error?: string; skipped?: boolean; note?: string }> {
  const keywords = extractKeywords(facet.query);
  const keywordQuery = keywords.slice(0, 6).join(' ') || facet.query.slice(0, 120);
  try {
    switch (source) {
      case 'hn': {
        const r = await withTimeout(searchHn(facet.query, 4), timeout + 2000);
        return { source, docs: r.docs, error: r.error };
      }
      case 'reddit': {
        if (!redditConfigured()) {
          return {
            source,
            docs: [],
            skipped: true,
            note: 'Reddit OAuth not configured (REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET).',
          };
        }
        const r = await withTimeout(searchReddit(facet.query, 4), timeout + 2000);
        return { source, docs: r.docs, error: r.error };
      }
      case 'pullpush': {
        if ((process.env.PULLPUSH_ENABLED || '').toLowerCase() !== 'true') {
          return { source, docs: [], skipped: true, note: 'PullPush archive disabled.' };
        }
        const r = await withTimeout(searchPullPush(facet.query, 3), timeout + 2000);
        return { source, docs: r.docs, error: r.error };
      }
      case 'producthunt': {
        const feed = await withTimeout(fetchProductHuntFeed(), timeout + 2000);
        if (feed.error) return { source, docs: [], error: feed.error };
        const matched = filterProductHunt(feed.docs, keywords, 3);
        return { source, docs: matched };
      }
      case 'github': {
        const r = await withTimeout(searchGitHub(keywordQuery, 3), timeout + 2000);
        return { source, docs: r.docs, error: r.error };
      }
      case 'wikipedia': {
        const r = await withTimeout(searchWikipedia(facet.query.slice(0, 200)), timeout + 2000);
        return { source, docs: r.docs, error: r.error };
      }
      case 'arxiv': {
        const r = await withTimeout(searchArxiv(keywordQuery, 3), timeout + 2000);
        return { source, docs: r.docs, error: r.error };
      }
      case 'pubmed': {
        const r = await withTimeout(searchPubMed(keywords.slice(0, 8).join(' ') || facet.query, 3), timeout + 2000);
        return { source, docs: r.docs, error: r.error };
      }
    }
  } catch (err) {
    return { source, docs: [], error: err instanceof Error ? err.message : String(err) };
  }
}

const KEYLESS_LABELS: Record<KeylessSource, string> = {
  hn: SOURCE_LABELS.hn!,
  reddit: SOURCE_LABELS.reddit!,
  pullpush: SOURCE_LABELS.reddit_archive!,
  producthunt: SOURCE_LABELS.producthunt!,
  github: SOURCE_LABELS.github!,
  wikipedia: SOURCE_LABELS.wikipedia!,
  arxiv: SOURCE_LABELS.arxiv!,
  pubmed: SOURCE_LABELS.pubmed!,
};

function keylessOutcomeId(source: KeylessSource): string {
  return source === 'pullpush' ? 'reddit_archive' : source;
}

/** Keyless fallback: fan a facet out over the keyless domain sources. */
export async function keylessSearch(facet: RetrievalFacet, limit = 6): Promise<ScopedSearchResult> {
  const timeout = searchTimeoutMs();
  const sources = keylessSourcesFor(facet);
  const settled = await Promise.all(sources.map((source) => runKeylessSource(source, facet, timeout)));
  const outcomes: BackendOutcome[] = [];
  const providers: string[] = [];
  const hitLists: DiscoveryHit[][] = [];
  const seen = new Set<string>();

  for (const result of settled) {
    const id = keylessOutcomeId(result.source);
    const label = KEYLESS_LABELS[result.source];
    if (result.skipped) {
      // PullPush is an optional archive switch; only Reddit reports as skipped.
      if (result.source === 'reddit') {
        outcomes.push({ id, label, count: 0, skipped: true, note: result.note });
      }
      continue;
    }
    providers.push(id);
    const docs = result.docs.filter((doc) => {
      const canon = canonicalUrl(doc.url);
      if (seen.has(canon)) return false;
      seen.add(canon);
      return true;
    });
    outcomes.push({
      id,
      label,
      count: docs.length,
      ...(result.error ? { error: result.error } : {}),
      ...(result.note ? { note: result.note } : {}),
    });
    hitLists.push(docs.map((doc) => docToHit(doc, facet)));
  }

  const hits = interleave(hitLists, Math.max(1, limit));
  return { hits, providers, outcomes };
}

/**
 * Search one facet with hard domain scoping. Uses the configured web-search
 * provider when available; otherwise falls back to keyless domain sources.
 */
export async function searchScopedFacet(
  facet: RetrievalFacet,
  limit = 6,
  searchType: 'lite' | 'auto' = 'auto',
): Promise<ScopedSearchResult> {
  const provider = detectWebProvider();
  if (provider) return providerSearch(provider, facet, limit, searchType);
  return keylessSearch(facet, limit);
}
