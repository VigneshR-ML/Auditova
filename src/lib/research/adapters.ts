// Research adapters. Every adapter is best-effort, timeout-bounded and returns
// normalised documents. Keyless sources double as the default path; Exa,
// Tavily, Brave, Serper and Reddit OAuth switch on when their env keys exist.

import dns from 'node:dns/promises';
import net from 'node:net';
import { cleanText, decodeEntities, overlapScore, stripHtml, truncate } from '@/lib/utils/text';
import { canonicalUrl, safeUrl } from '@/lib/utils/url';

export type WebProvider = 'exa' | 'tavily' | 'brave' | 'serper';

export interface ResearchDoc {
  source: string;
  source_label: string;
  url: string;
  title: string;
  author?: string | null;
  published_at?: string | null;
  snippet?: string;
  content: string;
  kind?: string;
  query?: string;
  /** Relevance-gate confidence (0..1). Set by the retrieval pipeline. */
  relevance?: number;
  metadata?: Record<string, unknown>;
}

export const SOURCE_LABELS: Record<string, string> = {
  exa: 'Exa',
  tavily: 'Tavily',
  brave: 'Brave Search',
  serper: 'Serper (Google)',
  web: 'Web search',
  hn: 'Hacker News',
  reddit: 'Reddit',
  reddit_archive: 'Reddit (PullPush)',
  github: 'GitHub',
  wikipedia: 'Wikipedia',
  arxiv: 'arXiv',
  pubmed: 'PubMed',
  producthunt: 'Product Hunt',
  user_link: 'User-provided link',
};

function env(name: string): string {
  return (process.env[name] || '').trim();
}

function timeoutMs(): number {
  const n = Number(process.env.RESEARCH_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 2000 ? Math.min(n, 25_000) : 12_000;
}

export function detectWebProvider(): WebProvider | null {
  const explicit = env('WEB_SEARCH_PROVIDER').toLowerCase();
  const order: WebProvider[] = ['exa', 'tavily', 'brave', 'serper'];
  if ((order as string[]).includes(explicit)) {
    const p = explicit as WebProvider;
    if (providerKey(p)) return p;
  }
  for (const p of order) if (providerKey(p)) return p;
  return null;
}

export function providerKey(provider: WebProvider): string {
  switch (provider) {
    case 'exa':
      return env('EXA_API_KEY');
    case 'tavily':
      return env('TAVILY_API_KEY');
    case 'brave':
      return env('BRAVE_SEARCH_API_KEY');
    case 'serper':
      return env('SERPER_API_KEY');
  }
}

export function webSearchProviderLabel(): string | null {
  const p = detectWebProvider();
  return p ? SOURCE_LABELS[p]! : null;
}

export function redditConfigured(): boolean {
  return Boolean(env('REDDIT_CLIENT_ID') && env('REDDIT_CLIENT_SECRET'));
}

function isoOrNull(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof value !== 'string') return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

type MakeDocInput = Partial<Omit<ResearchDoc, 'published_at'>> & {
  source: string;
  url: string;
  title: string;
  content: string;
  published_at?: string | number | null;
};

function makeDoc(partial: MakeDocInput): ResearchDoc | null {
  const url = partial.url?.trim();
  if (!safeUrl(url)) return null;
  const content = cleanText(partial.content || '');
  if (content.length < 20) return null;
  return {
    source: partial.source,
    source_label: partial.source_label ?? SOURCE_LABELS[partial.source] ?? partial.source,
    url,
    title: cleanText(partial.title || url).slice(0, 300) || url,
    author: partial.author ? cleanText(String(partial.author)).slice(0, 120) : null,
    published_at: isoOrNull(partial.published_at ?? null),
    snippet: partial.snippet ? cleanText(partial.snippet).slice(0, 500) : truncate(content, 360),
    content,
    kind: partial.kind,
    query: partial.query,
    metadata: partial.metadata ?? {},
  };
}

async function fetchJson(url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<unknown> {
  const { timeoutMs: t, ...rest } = init;
  const res = await fetch(url, {
    ...rest,
    headers: { accept: 'application/json', 'user-agent': 'AuditovaBot/1.0 (+https://auditova.app)', ...(rest.headers ?? {}) },
    signal: AbortSignal.timeout(t ?? timeoutMs()),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 160)}`);
  }
  return res.json();
}

// ── Web search providers ─────────────────────────────────────────────────────

export interface WebSearchResult {
  provider: WebProvider | null;
  docs: ResearchDoc[];
  error?: string;
}

export async function searchWeb(query: string, count: number, kind?: string, objective?: string): Promise<WebSearchResult> {
  const provider = detectWebProvider();
  if (!provider) return { provider: null, docs: [] };
  const key = providerKey(provider);
  const t = timeoutMs();
  try {
    let docs: (ResearchDoc | null)[] = [];
    if (provider === 'exa') {
      const json = (await fetchJson('https://api.exa.ai/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key },
        body: JSON.stringify({
          query,
          numResults: Math.min(count, 10),
          type: 'auto',
          objective:
            objective ??
            `Find public evidence for the ${kind ?? 'research'} facet. Rank primary sources and first-hand reports above generic summaries; exclude pages that only mention the topic without evidence. Extract concrete facts, prices, observed pain, and limitations.`,
          contents: { highlights: true },
        }),
        timeoutMs: t,
      })) as {
        results?: { title?: string; url?: string; text?: string; summary?: string; publishedDate?: string; author?: string; highlights?: string[] }[];
      };
      docs = (json.results ?? []).map((r) =>
        makeDoc({
          source: 'exa',
          url: r.url ?? '',
          title: r.title ?? '',
          author: r.author ?? null,
          published_at: r.publishedDate ?? null,
          content: (r.highlights ?? []).join(' ') || r.text || r.summary || '',
          kind,
          query,
        }),
      );
    } else if (provider === 'tavily') {
      const json = (await fetchJson('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({ query, max_results: Math.min(count, 10), search_depth: 'basic', topic: 'general' }),
        timeoutMs: t,
      })) as {
        results?: { title?: string; url?: string; content?: string; published_date?: string; score?: number }[];
      };
      docs = (json.results ?? []).map((r) =>
        makeDoc({
          source: 'tavily',
          url: r.url ?? '',
          title: r.title ?? '',
          published_at: r.published_date ?? null,
          content: r.content ?? '',
          kind,
          query,
          metadata: { score: r.score },
        }),
      );
    } else if (provider === 'brave') {
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${Math.min(count, 10)}`;
      const json = (await fetchJson(url, {
        headers: { 'x-subscription-token': key },
        timeoutMs: t,
      })) as {
        web?: { results?: { title?: string; url?: string; description?: string; age?: string; page_age?: string }[] };
      };
      docs = (json.web?.results ?? []).map((r) =>
        makeDoc({
          source: 'brave',
          url: r.url ?? '',
          title: r.title ?? '',
          published_at: r.page_age ?? r.age ?? null,
          content: stripHtml(r.description ?? ''),
          kind,
          query,
        }),
      );
    } else {
      const json = (await fetchJson('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': key },
        body: JSON.stringify({ q: query, num: Math.min(count, 10) }),
        timeoutMs: t,
      })) as {
        organic?: { title?: string; link?: string; snippet?: string; date?: string }[];
      };
      docs = (json.organic ?? []).map((r) =>
        makeDoc({
          source: 'serper',
          url: r.link ?? '',
          title: r.title ?? '',
          published_at: r.date ?? null,
          content: r.snippet ?? '',
          kind,
          query,
        }),
      );
    }
    return { provider, docs: docs.filter((d): d is ResearchDoc => Boolean(d)) };
  } catch (err) {
    return { provider, docs: [], error: err instanceof Error ? err.message : String(err) };
  }
}

// ── Hacker News (Algolia, keyless) ───────────────────────────────────────────

export async function searchHn(query: string, limit = 6): Promise<{ docs: ResearchDoc[]; error?: string }> {
  try {
    const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(query)}&tags=(story,comment)&hitsPerPage=${Math.min(limit, 20)}`;
    const json = (await fetchJson(url)) as {
      hits?: {
        objectID?: string;
        title?: string | null;
        story_title?: string | null;
        url?: string | null;
        story_url?: string | null;
        author?: string;
        created_at?: string;
        story_text?: string | null;
        comment_text?: string | null;
        points?: number | null;
        num_comments?: number | null;
        _tags?: string[];
      }[];
    };
    const docs: (ResearchDoc | null)[] = [];
    for (const hit of json.hits ?? []) {
      if (!hit.objectID) continue;
      const rawText = hit.comment_text || hit.story_text || '';
      const body = stripHtml(rawText);
      const title = cleanText(hit.title || hit.story_title || body.slice(0, 110) || 'Hacker News discussion');
      const isComment = (hit._tags ?? []).includes('comment') || Boolean(hit.comment_text);
      const discussionUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
      const external = !isComment ? hit.url || hit.story_url : null;
      docs.push(
        makeDoc({
          source: 'hn',
          url: discussionUrl,
          title: `${isComment ? 'Comment on: ' : ''}${title}`,
          author: hit.author ?? null,
          published_at: hit.created_at ?? null,
          content: body || title,
          kind: isComment ? 'pain_point' : 'demand_signal',
          metadata: {
            points: hit.points ?? null,
            num_comments: hit.num_comments ?? null,
            external_url: external ?? null,
            hn_id: hit.objectID,
            is_comment: isComment,
          },
        }),
      );
    }
    return { docs: docs.filter((d): d is ResearchDoc => Boolean(d)) };
  } catch (err) {
    return { docs: [], error: err instanceof Error ? err.message : String(err) };
  }
}

// ── Reddit (OAuth; optional) ─────────────────────────────────────────────────

const globalForReddit = globalThis as unknown as { __auditovaRedditToken?: { token: string; expiresAt: number } };

async function redditToken(): Promise<string | null> {
  const id = env('REDDIT_CLIENT_ID');
  const secret = env('REDDIT_CLIENT_SECRET');
  if (!id || !secret) return null;
  const cached = globalForReddit.__auditovaRedditToken;
  if (cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
  const basic = Buffer.from(`${id}:${secret}`).toString('base64');
  const res = await fetch('https://www.reddit.com/api/v1/access_token', {
    method: 'POST',
    headers: {
      authorization: `Basic ${basic}`,
      'content-type': 'application/x-www-form-urlencoded',
      'user-agent': 'Auditova/1.0 (market evidence research)',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(timeoutMs()),
  });
  if (!res.ok) throw new Error(`Reddit token HTTP ${res.status}`);
  const json = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!json.access_token) throw new Error('Reddit token missing');
  globalForReddit.__auditovaRedditToken = {
    token: json.access_token,
    expiresAt: Date.now() + (json.expires_in ?? 3600) * 1000,
  };
  return json.access_token;
}

export async function searchReddit(query: string, limit = 6): Promise<{ docs: ResearchDoc[]; error?: string; skipped?: boolean }> {
  try {
    const token = await redditToken();
    if (!token) return { docs: [], skipped: true };
    const url = `https://oauth.reddit.com/search?q=${encodeURIComponent(query)}&limit=${Math.min(limit, 15)}&sort=relevance&t=all&raw_json=1`;
    const json = (await fetchJson(url, {
      headers: { authorization: `Bearer ${token}`, 'user-agent': 'Auditova/1.0 (market evidence research)' },
    })) as {
      data?: {
        children?: {
          data?: {
            title?: string;
            selftext?: string;
            permalink?: string;
            author?: string;
            created_utc?: number;
            subreddit?: string;
            score?: number;
            num_comments?: number;
          };
        }[];
      };
    };
    const docs: (ResearchDoc | null)[] = [];
    for (const child of json.data?.children ?? []) {
      const p = child.data;
      if (!p?.permalink || !p.title) continue;
      const content = [p.title, p.selftext].filter(Boolean).join('\n\n');
      docs.push(
        makeDoc({
          source: 'reddit',
          url: `https://www.reddit.com${p.permalink}`,
          title: p.title,
          author: p.author ? `u/${p.author}` : null,
          published_at: p.created_utc ?? null,
          content,
          kind: 'pain_point',
          metadata: { subreddit: p.subreddit, score: p.score, num_comments: p.num_comments },
        }),
      );
    }
    return { docs: docs.filter((d): d is ResearchDoc => Boolean(d)) };
  } catch (err) {
    return { docs: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** Best-effort Reddit archive fallback (off unless PULLPUSH_ENABLED=true). */
export async function searchPullPush(query: string, limit = 5): Promise<{ docs: ResearchDoc[]; skipped?: boolean; error?: string }> {
  if (env('PULLPUSH_ENABLED') !== 'true') return { docs: [], skipped: true };
  try {
    const url = `https://api.pullpush.io/reddit/search/submission/?q=${encodeURIComponent(query)}&size=${Math.min(limit, 10)}`;
    const json = (await fetchJson(url)) as {
      data?: { title?: string; selftext?: string; permalink?: string; author?: string; created_utc?: number; subreddit?: string; score?: number }[];
    };
    const docs = (json.data ?? [])
      .map((p) =>
        makeDoc({
          source: 'reddit_archive',
          url: p.permalink ? `https://www.reddit.com${p.permalink}` : '',
          title: p.title ?? '',
          author: p.author ? `u/${p.author}` : null,
          published_at: p.created_utc ?? null,
          content: [p.title, p.selftext].filter(Boolean).join('\n\n'),
          kind: 'pain_point',
          metadata: { subreddit: p.subreddit, score: p.score, archive: 'pullpush' },
        }),
      )
      .filter((d): d is ResearchDoc => Boolean(d));
    return { docs };
  } catch (err) {
    return { docs: [], error: err instanceof Error ? err.message : String(err) };
  }
}

// ── GitHub repositories (keyless, optional token) ───────────────────────────

export async function searchGitHub(query: string, limit = 5): Promise<{ docs: ResearchDoc[]; error?: string }> {
  try {
    const token = env('GITHUB_TOKEN');
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(query)}&sort=stars&order=desc&per_page=${Math.min(limit, 10)}`;
    const json = (await fetchJson(url, {
      headers: {
        accept: 'application/vnd.github+json',
        'x-github-api-version': '2022-11-28',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    })) as {
      items?: {
        full_name?: string;
        html_url?: string;
        description?: string | null;
        stargazers_count?: number;
        owner?: { login?: string };
        pushed_at?: string;
        topics?: string[];
        language?: string | null;
      }[];
    };
    const docs = (json.items ?? [])
      .map((r) =>
        makeDoc({
          source: 'github',
          url: r.html_url ?? '',
          title: r.full_name ?? '',
          author: r.owner?.login ?? null,
          published_at: r.pushed_at ?? null,
          content: [r.full_name, r.description, r.language ? `Language: ${r.language}` : '', (r.topics ?? []).length ? `Topics: ${(r.topics ?? []).join(', ')}` : '']
            .filter(Boolean)
            .join('. '),
          kind: 'competitor',
          metadata: { stars: r.stargazers_count ?? 0, language: r.language ?? null, topics: r.topics ?? [] },
        }),
      )
      .filter((d): d is ResearchDoc => Boolean(d));
    return { docs };
  } catch (err) {
    return { docs: [], error: err instanceof Error ? err.message : String(err) };
  }
}

// ── Wikipedia (keyless) ──────────────────────────────────────────────────────

export async function searchWikipedia(query: string): Promise<{ docs: ResearchDoc[]; error?: string }> {
  try {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=2&format=json&origin=*`;
    const search = (await fetchJson(searchUrl)) as { query?: { search?: { title?: string; pageid?: number; snippet?: string }[] } };
    const hits = search.query?.search ?? [];
    if (hits.length === 0) return { docs: [] };
    const ids = hits.map((h) => h.pageid).filter((n): n is number => typeof n === 'number');
    if (ids.length === 0) return { docs: [] };
    const extractUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&exintro=1&pageids=${ids.join('|')}&format=json&origin=*&redirects=1`;
    const ext = (await fetchJson(extractUrl)) as { query?: { pages?: Record<string, { title?: string; extract?: string; fullurl?: string }> } };
    const docs: (ResearchDoc | null)[] = [];
    for (const id of ids) {
      const page = ext.query?.pages?.[String(id)];
      if (!page?.extract || !page.title) continue;
      docs.push(
        makeDoc({
          source: 'wikipedia',
          url: `https://en.wikipedia.org/?curid=${id}`,
          title: page.title,
          content: page.extract,
          kind: 'market_signal',
          metadata: { pageid: id },
        }),
      );
    }
    return { docs: docs.filter((d): d is ResearchDoc => Boolean(d)) };
  } catch (err) {
    return { docs: [], error: err instanceof Error ? err.message : String(err) };
  }
}

// ── arXiv (keyless, best-effort) ─────────────────────────────────────────────

function xmlText(value: string): string {
  return decodeEntities(value.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export async function searchArxiv(query: string, limit = 3): Promise<{ docs: ResearchDoc[]; error?: string }> {
  try {
    const terms = query
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 6)
      .map((t) => `all:${encodeURIComponent(t.replace(/[^a-zA-Z0-9-]/g, ''))}`)
      .filter((t) => t !== 'all:')
      .join('+AND+');
    if (!terms) return { docs: [] };
    const url = `https://export.arxiv.org/api/query?search_query=${terms}&start=0&max_results=${Math.min(limit, 5)}`;
    const res = await fetch(url, {
      headers: { 'user-agent': 'AuditovaBot/1.0' },
      signal: AbortSignal.timeout(Math.min(timeoutMs(), 8000)),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const entries = xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? [];
    const docs: (ResearchDoc | null)[] = [];
    for (const entry of entries) {
      const id = xmlText(entry.match(/<id>([\s\S]*?)<\/id>/)?.[1] ?? '');
      const title = xmlText(entry.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? '');
      const summary = xmlText(entry.match(/<summary>([\s\S]*?)<\/summary>/)?.[1] ?? '');
      const published = xmlText(entry.match(/<published>([\s\S]*?)<\/published>/)?.[1] ?? '');
      const author = xmlText(entry.match(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/)?.[1] ?? '');
      if (!id || !title || !summary) continue;
      docs.push(
        makeDoc({
          source: 'arxiv',
          url: id,
          title,
          author: author || null,
          published_at: published || null,
          content: `${title}. ${summary}`,
          kind: 'market_signal',
        }),
      );
    }
    return { docs: docs.filter((d): d is ResearchDoc => Boolean(d)) };
  } catch (err) {
    return { docs: [], error: err instanceof Error ? err.message : String(err) };
  }
}

// ── PubMed E-utilities (keyless, health/medical claims only) ─────────────────

export async function searchPubMed(query: string, limit = 3): Promise<{ docs: ResearchDoc[]; error?: string }> {
  try {
    const term = query
      .split(/\s+/)
      .filter((t) => t.length > 1)
      .slice(0, 10)
      .join(' ')
      .trim();
    if (!term) return { docs: [] };
    const t = Math.min(timeoutMs(), 10_000);
    const searchUrl =
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/esearch.fcgi?db=pubmed&term=${encodeURIComponent(term)}` +
      `&retmax=${Math.min(limit, 5)}&retmode=json&sort=relevance`;
    const search = (await fetchJson(searchUrl, { timeoutMs: t })) as {
      esearchresult?: { idlist?: string[] };
    };
    const ids = (search.esearchresult?.idlist ?? []).filter((id) => /^\d+$/.test(id));
    if (ids.length === 0) return { docs: [] };
    const res = await fetch(
      `https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pubmed&id=${ids.join(',')}&rettype=abstract&retmode=xml`,
      {
        headers: { 'user-agent': 'AuditovaBot/1.0 (+https://auditova.app)' },
        signal: AbortSignal.timeout(t),
      },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    const articles = xml.match(/<PubmedArticle>[\s\S]*?<\/PubmedArticle>/g) ?? [];
    const docs: (ResearchDoc | null)[] = [];
    for (const art of articles) {
      const pmid = xmlText(art.match(/<PMID[^>]*>([\s\S]*?)<\/PMID>/)?.[1] ?? '');
      const title = xmlText(art.match(/<ArticleTitle>([\s\S]*?)<\/ArticleTitle>/)?.[1] ?? '');
      const abstractParts = (art.match(/<AbstractText[^>]*>[\s\S]*?<\/AbstractText>/g) ?? []).map((part) => xmlText(part));
      const abstract = abstractParts.join(' ').trim();
      const journal = xmlText(art.match(/<Journal>[\s\S]*?<Title>([\s\S]*?)<\/Title>/)?.[1] ?? '');
      const year = xmlText(art.match(/<PubDate>[\s\S]*?<Year>(\d{4})<\/Year>/)?.[1] ?? '');
      if (!pmid || !title || !abstract) continue;
      docs.push(
        makeDoc({
          source: 'pubmed',
          url: `https://pubmed.ncbi.nlm.nih.gov/${pmid}/`,
          title,
          published_at: year ? `${year}-01-01` : null,
          content: `${title}. ${abstract}${journal ? ` (${journal})` : ''}`,
          kind: 'market_signal',
          metadata: { pmid, journal: journal || null },
        }),
      );
    }
    return { docs: docs.filter((d): d is ResearchDoc => Boolean(d)) };
  } catch (err) {
    return { docs: [], error: err instanceof Error ? err.message : String(err) };
  }
}

// ── Product Hunt RSS feed (keyless) ──────────────────────────────────────────

export async function fetchProductHuntFeed(): Promise<{ docs: ResearchDoc[]; error?: string }> {
  try {
    const res = await fetch('https://www.producthunt.com/feed', {
      headers: { 'user-agent': 'AuditovaBot/1.0', accept: 'application/rss+xml, application/xml, text/xml' },
      signal: AbortSignal.timeout(Math.min(timeoutMs(), 9000)),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = await res.text();
    // The feed is Atom (<entry>); older mirrors used RSS (<item>). Support both.
    const entries = [...(xml.match(/<entry>[\s\S]*?<\/entry>/g) ?? []), ...(xml.match(/<item>[\s\S]*?<\/item>/g) ?? [])];
    const docs: (ResearchDoc | null)[] = [];
    for (const entry of entries) {
      const title = xmlText(entry.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] ?? '');
      const atomLink = entry.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/)?.[1] ?? entry.match(/<link[^>]*href=["']([^"']+)["']/)?.[1];
      const rssLink = xmlText(entry.match(/<link>([\s\S]*?)<\/link>/)?.[1] ?? '');
      const link = atomLink ? decodeEntities(atomLink) : rssLink;
      const rawDesc = entry.match(/<(?:content|summary|description)[^>]*>([\s\S]*?)<\/(?:content|summary|description)>/)?.[1] ?? '';
      const description = cleanText(stripHtml(decodeEntities(rawDesc.replace(/<!\[CDATA\[|\]\]>/g, ''))));
      const pubDate = xmlText(entry.match(/<(?:published|pubDate)>([\s\S]*?)<\/(?:published|pubDate)>/)?.[1] ?? '');
      const author = xmlText(entry.match(/<author>[\s\S]*?<name>([\s\S]*?)<\/name>/)?.[1] ?? '');
      if (!title || !link) continue;
      docs.push(
        makeDoc({
          source: 'producthunt',
          url: link,
          title,
          author: author || null,
          published_at: pubDate || null,
          content: description || title,
          kind: 'competitor',
        }),
      );
    }
    return { docs: docs.filter((d): d is ResearchDoc => Boolean(d)) };
  } catch (err) {
    return { docs: [], error: err instanceof Error ? err.message : String(err) };
  }
}

/** Pick Product Hunt launches that match the idea's keywords. */
export function filterProductHunt(docs: ResearchDoc[], keywords: string[], limit = 4): ResearchDoc[] {
  const terms = keywords.filter((k) => k.length > 2).slice(0, 10);
  if (terms.length === 0) return [];
  return docs
    .map((doc) => ({
      doc,
      score: overlapScore(terms.join(' '), `${doc.title} ${doc.content}`),
    }))
    .filter((x) => x.score >= 0.2)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.doc);
}

// ── User-provided links: SSRF-safe fetch ─────────────────────────────────────

export function isPrivateIp(ip: string): boolean {
  const version = net.isIP(ip);
  if (version === 4) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === undefined || b === undefined) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (version === 6) {
    const lower = ip.toLowerCase();
    if (lower === '::' || lower === '::1') return true;
    const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped?.[1]) return isPrivateIp(mapped[1]);
    if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true;
    return false;
  }
  return true;
}

export async function assertPublicUrl(url: URL): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http(s) URLs are allowed');
  if (url.username || url.password) throw new Error('Credentials in URLs are not allowed');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local hostnames are not allowed');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Private network addresses are not allowed');
    return;
  }
  const addrs = await dns.lookup(host, { all: true, verbatim: true });
  if (addrs.length === 0) throw new Error('Hostname did not resolve');
  for (const a of addrs) {
    if (isPrivateIp(a.address)) throw new Error('Hostname resolves to a private network address');
  }
}

const MAX_PAGE_BYTES = 400_000;

export async function fetchUserLink(rawUrl: string): Promise<{ doc: ResearchDoc | null; error?: string }> {
  try {
    let current = safeUrl(rawUrl);
    if (!current) return { doc: null, error: 'Invalid URL' };
    let res: Response | null = null;
    for (let hop = 0; hop < 4; hop++) {
      await assertPublicUrl(current);
      res = await fetch(current.toString(), {
        redirect: 'manual',
        headers: {
          'user-agent': 'AuditovaBot/1.0 (+https://auditova.app)',
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
        },
        signal: AbortSignal.timeout(Math.min(timeoutMs(), 10_000)),
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        current = safeUrl(new URL(location, current).toString());
        if (!current) return { doc: null, error: 'Invalid redirect' };
        continue;
      }
      break;
    }
    if (!res) return { doc: null, error: 'No response' };
    if (!res.ok) return { doc: null, error: `HTTP ${res.status}` };
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType && !/text\/html|text\/plain|application\/xhtml|application\/xml/.test(contentType)) {
      return { doc: null, error: `Unsupported content type: ${contentType.split(';')[0]}` };
    }
    const raw = (await res.text()).slice(0, MAX_PAGE_BYTES);
    const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = cleanText(decodeEntities(titleMatch?.[1] ?? '')) || current.hostname;
    const main = raw.match(/<(article|main)[^>]*>([\s\S]*?)<\/\1>/i)?.[2] ?? raw;
    const text = cleanText(stripHtml(main)).slice(0, 12_000);
    if (text.length < 60) return { doc: null, error: 'Page had too little readable text' };
    const desc = raw.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1];
    const doc = makeDoc({
      source: 'user_link',
      url: current.toString(),
      title,
      content: text,
      snippet: desc ? cleanText(decodeEntities(desc)).slice(0, 500) : truncate(text, 360),
      kind: 'other',
      metadata: { canonical: canonicalUrl(current.toString()) },
    });
    return doc ? { doc } : { doc: null, error: 'Could not parse page' };
  } catch (err) {
    return { doc: null, error: err instanceof Error ? err.message : String(err) };
  }
}
