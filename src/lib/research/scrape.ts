// Full-page scraping for the retrieval pipeline. Never trusts search snippets:
// pages are fetched in full through Firecrawl when configured, otherwise via an
// SSRF-safe fetch + a pure readable-markdown extractor. Keyless API documents
// (HN, Reddit, arXiv, Wikipedia, PubMed) that already carry their full text
// are accepted directly with `via: 'api'`.

import { assertPublicUrl } from './adapters';
import { cleanText, decodeEntities } from '@/lib/utils/text';
import { safeUrl } from '@/lib/utils/url';

export type ScrapeVia = 'firecrawl' | 'fetch' | 'api' | 'failed';

export interface ScrapeResult {
  ok: boolean;
  via: ScrapeVia;
  url: string;
  final_url?: string;
  title?: string;
  description?: string;
  content: string;
  error?: string;
}

export const MAX_CONTENT_CHARS = 18_000;
const MAX_HTML_BYTES = 900_000;
const MIN_SCRAPED_CHARS = 60;
const MAX_REDIRECTS = 4;

function timeoutMs(): number {
  const n = Number(process.env.RESEARCH_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 2000 ? Math.min(n, 25_000) : 12_000;
}

function cleanMarkdown(raw: string): string {
  return String(raw || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function metaContent(html: string, names: string[]): string {
  const metas = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metas) {
    const nameMatch = tag.match(/(?:name|property)\s*=\s*["']([^"']+)["']/i);
    if (!nameMatch || !names.includes(nameMatch[1]!.toLowerCase())) continue;
    const contentMatch = tag.match(/content\s*=\s*["']([^"']*)["']/i);
    if (contentMatch?.[1]) return cleanText(decodeEntities(contentMatch[1]));
  }
  return '';
}

function inlineText(html: string): string {
  return cleanText(decodeEntities(html.replace(/<[^>]+>/g, ' ')));
}

function htmlToTextBlocks(fragment: string): string {
  let s = fragment;
  // Headings → markdown headings.
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, level: string, inner: string) => {
    const text = inlineText(inner);
    return text ? `\n\n${'#'.repeat(Number(level))} ${text}\n\n` : '\n\n';
  });
  // List items.
  s = s.replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_m, inner: string) => {
    const text = inlineText(inner);
    return text ? `\n- ${text}\n` : '\n';
  });
  // Links → [text](href) for absolute http(s) links.
  s = s.replace(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href: string, inner: string) => {
    const text = inlineText(inner);
    const url = safeUrl(decodeEntities(href));
    if (text && url && /^https?:$/.test(url.protocol)) return `[${text}](${url.toString()})`;
    return text;
  });
  // Block boundaries.
  s = s.replace(/<\/?(?:p|div|section|article|main|blockquote|tr|table|ul|ol|dl|dt|dd|figure|figcaption|pre|header|footer)\b[^>]*>/gi, '\n\n');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<hr\s*\/?>/gi, '\n\n');
  // Drop any remaining tags (inline spans, bold, images, inputs…).
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  s = s.replace(/\u00a0/g, ' ');
  const lines = s.split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim());
  const out: string[] = [];
  let prevBlank = false;
  for (const line of lines) {
    if (!line) {
      if (out.length > 0 && !prevBlank) {
        out.push('');
        prevBlank = true;
      }
      continue;
    }
    out.push(line);
    prevBlank = false;
  }
  return out.join('\n').trim();
}

/**
 * Pure HTML → readable markdown extractor. Strips scripts, styles, navigation,
 * forms and ads; prefers the longest <article>/<main>; converts headings, list
 * items, links and paragraphs to clean markdown.
 */
export function htmlToReadableMarkdown(html: string): { title: string; description: string; markdown: string } {
  const raw = String(html || '').replace(/\r\n?/g, '\n');
  const titleTag = raw.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const title = cleanText(decodeEntities(titleTag ?? '')) || metaContent(raw, ['og:title', 'twitter:title']);
  const description = metaContent(raw, ['description', 'og:description', 'twitter:description']);

  let body = raw
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|iframe|template|object|embed|form|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  // Collapse source whitespace/newlines inside markup; explicit breaks are
  // re-inserted by block tags below.
  body = body.replace(/\s*\n\s*/g, ' ');

  // Prefer the longest article/main block if it carries enough text.
  const candidates: string[] = [];
  for (const m of body.matchAll(/<article\b[^>]*>([\s\S]*?)<\/article>/gi)) if (m[1]) candidates.push(m[1]);
  for (const m of body.matchAll(/<main\b[^>]*>([\s\S]*?)<\/main>/gi)) if (m[1]) candidates.push(m[1]);
  candidates.sort((a, b) => b.length - a.length);
  let main = body;
  for (const candidate of candidates) {
    if (inlineText(candidate).length >= 200) {
      main = candidate;
      break;
    }
  }
  if (main === body) {
    const bodyMatch = body.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
    if (bodyMatch?.[1]) main = bodyMatch[1];
  }

  let markdown = htmlToTextBlocks(main);
  if (markdown.length < 40) {
    // Fall back to a flat text extraction of the whole document.
    markdown = cleanText(decodeEntities(raw.replace(/<[^>]+>/g, ' ')));
  }
  if (markdown.length > MAX_CONTENT_CHARS) {
    const cut = markdown.slice(0, MAX_CONTENT_CHARS);
    const lastBreak = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('. '));
    markdown = (lastBreak > MAX_CONTENT_CHARS * 0.6 ? cut.slice(0, lastBreak + 1) : cut).trim();
  }
  return { title: title.slice(0, 300), description: description.slice(0, 500), markdown };
}

/** Scrape a page through Firecrawl (when a key is available). */
export async function firecrawlScrape(url: string, apiKey = (process.env.FIRECRAWL_API_KEY || '').trim()): Promise<ScrapeResult> {
  if (!apiKey) return { ok: false, via: 'failed', url, content: '', error: 'FIRECRAWL_API_KEY is not configured' };
  try {
    const res = await fetch('https://api.firecrawl.dev/v1/scrape', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ url, formats: ['markdown'], onlyMainContent: true }),
      signal: AbortSignal.timeout(Math.max(timeoutMs(), 15_000)),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, via: 'failed', url, content: '', error: `Firecrawl HTTP ${res.status}: ${text.slice(0, 140)}` };
    }
    const json = (await res.json()) as {
      success?: boolean;
      data?: { markdown?: string; metadata?: { title?: string; description?: string; sourceURL?: string } };
    };
    const markdown = cleanMarkdown(json.data?.markdown ?? '');
    if (!json.data || markdown.length < MIN_SCRAPED_CHARS) {
      return { ok: false, via: 'failed', url, content: '', error: 'Firecrawl returned no readable markdown' };
    }
    return {
      ok: true,
      via: 'firecrawl',
      url,
      final_url: json.data.metadata?.sourceURL || url,
      title: cleanText(json.data.metadata?.title ?? ''),
      description: cleanText(json.data.metadata?.description ?? ''),
      content: markdown.slice(0, MAX_CONTENT_CHARS),
    };
  } catch (err) {
    return { ok: false, via: 'failed', url, content: '', error: err instanceof Error ? err.message : String(err) };
  }
}

/** SSRF-safe full-page fetch with a clean readable-markdown extractor. */
export async function fetchPageSafe(rawUrl: string, opts: { timeoutMs?: number } = {}): Promise<ScrapeResult> {
  try {
    let current = safeUrl(rawUrl);
    if (!current) return { ok: false, via: 'failed', url: rawUrl, content: '', error: 'Invalid URL' };
    let res: Response | null = null;
    for (let hop = 0; hop < MAX_REDIRECTS; hop++) {
      await assertPublicUrl(current);
      res = await fetch(current.toString(), {
        redirect: 'manual',
        headers: {
          'user-agent': 'AuditovaBot/1.0 (+https://auditova.app)',
          accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,text/markdown;q=0.8,*/*;q=0.3',
          'accept-language': 'en-US,en;q=0.8',
        },
        signal: AbortSignal.timeout(Math.min(opts.timeoutMs ?? timeoutMs(), 15_000)),
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        current = safeUrl(new URL(location, current).toString());
        if (!current) return { ok: false, via: 'failed', url: rawUrl, content: '', error: 'Invalid redirect' };
        continue;
      }
      break;
    }
    if (!res) return { ok: false, via: 'failed', url: rawUrl, content: '', error: 'No response' };
    if (!res.ok) return { ok: false, via: 'failed', url: rawUrl, content: '', error: `HTTP ${res.status}` };
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const isHtml = !contentType || /text\/html|application\/xhtml|application\/xml|text\/xml/.test(contentType);
    const isText = /text\/plain|text\/markdown|text\/x-markdown/.test(contentType);
    if (!isHtml && !isText) {
      return { ok: false, via: 'failed', url: rawUrl, content: '', error: `Unsupported content type: ${contentType.split(';')[0]}` };
    }
    const declared = Number(res.headers.get('content-length') || 0);
    if (Number.isFinite(declared) && declared > 3_000_000) {
      return { ok: false, via: 'failed', url: rawUrl, content: '', error: 'Page too large' };
    }
    const raw = (await res.text()).slice(0, MAX_HTML_BYTES);
    const finalUrl = current.toString();
    if (isHtml) {
      const parsed = htmlToReadableMarkdown(raw);
      const content = parsed.markdown.slice(0, MAX_CONTENT_CHARS);
      if (content.length < MIN_SCRAPED_CHARS) {
        return { ok: false, via: 'failed', url: rawUrl, content: '', error: 'Page had too little readable text' };
      }
      return {
        ok: true,
        via: 'fetch',
        url: rawUrl,
        final_url: finalUrl,
        title: parsed.title || current.hostname,
        description: parsed.description,
        content,
      };
    }
    const content = cleanMarkdown(raw).slice(0, MAX_CONTENT_CHARS);
    if (content.length < MIN_SCRAPED_CHARS) {
      return { ok: false, via: 'failed', url: rawUrl, content: '', error: 'Page had too little readable text' };
    }
    return { ok: true, via: 'fetch', url: rawUrl, final_url: finalUrl, title: current.hostname, content };
  } catch (err) {
    return { ok: false, via: 'failed', url: rawUrl, content: '', error: err instanceof Error ? err.message : String(err) };
  }
}

/** Firecrawl when configured (falling back to the safe extractor on failure). */
export async function scrapeUrl(rawUrl: string, opts: { apiKey?: string } = {}): Promise<ScrapeResult> {
  const apiKey = opts.apiKey ?? (process.env.FIRECRAWL_API_KEY || '').trim();
  if (apiKey) {
    const fc = await firecrawlScrape(rawUrl, apiKey);
    if (fc.ok) return fc;
    const fallback = await fetchPageSafe(rawUrl);
    if (fallback.ok) return fallback;
    return { ...fallback, error: `Firecrawl: ${fc.error ?? 'failed'}; extractor: ${fallback.error ?? 'failed'}` };
  }
  return fetchPageSafe(rawUrl);
}

/**
 * Scrape a discovery hit. Keyless API documents whose text is already at least
 * 200 characters are treated as full content (`via: 'api'`); everything else is
 * scraped as a full page.
 */
export async function scrapeDiscoveryHit(
  hit: { url: string; title?: string; full_content?: string; source?: string },
  opts: { apiKey?: string } = {},
): Promise<ScrapeResult> {
  const inline = String(hit.full_content || '').trim();
  if (inline.length >= 200) {
    return {
      ok: true,
      via: 'api',
      url: hit.url,
      title: hit.title ?? '',
      content: cleanMarkdown(inline).slice(0, MAX_CONTENT_CHARS),
    };
  }
  // Exa search results are deliberately requested with highlights (the
  // token-efficient search response). When the target site blocks our safe
  // fetcher, use Exa's contents endpoint for the known URL instead of either
  // discarding the result or treating a search highlight as a full document.
  // This keeps the evidence gate's full-text requirement intact.
  const exaKey = (opts.apiKey ?? process.env.EXA_API_KEY ?? '').trim();
  if (hit.source === 'exa' && exaKey) {
    try {
      const response = await fetch('https://api.exa.ai/contents', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': exaKey },
        body: JSON.stringify({ ids: [hit.url], text: { maxCharacters: MAX_CONTENT_CHARS } }),
        signal: AbortSignal.timeout(Math.max(timeoutMs(), 15_000)),
      });
      if (response.ok) {
        const json = (await response.json()) as {
          results?: { url?: string; title?: string; text?: string }[];
        };
        const result = json.results?.[0];
        const content = cleanMarkdown(result?.text ?? '');
        if (content.length >= MIN_SCRAPED_CHARS) {
          return {
            ok: true,
            via: 'api',
            url: hit.url,
            final_url: result?.url || hit.url,
            title: cleanText(result?.title ?? hit.title ?? ''),
            content: content.slice(0, MAX_CONTENT_CHARS),
          };
        }
      }
    } catch {
      // Fall through to the SSRF-safe fetcher. A provider outage must not
      // make the entire hearing fail.
    }
  }
  return scrapeUrl(hit.url, opts);
}
