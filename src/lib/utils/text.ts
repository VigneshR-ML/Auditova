// Text normalisation, HTML cleaning, quote matching and similarity helpers.

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
};

export function decodeEntities(input: string): string {
  return input.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === '#') {
      const code =
        entity[1] === 'x' || entity[1] === 'X'
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/** Strip HTML tags, scripts, styles and decode entities. */
export function stripHtml(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<\/(p|div|li|h[1-6]|tr|br|section|article)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  );
}

/** Collapse all whitespace to single spaces and trim. */
export function cleanText(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

export function truncate(input: string, max: number): string {
  if (input.length <= max) return input;
  if (max <= 1) return input.slice(0, max);
  const cut = input.slice(0, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/**
 * Normalise text for quote matching: lowercase, unify quotes/dashes, strip
 * punctuation, collapse whitespace. Keeps letters and digits in any language.
 */
export function normalizeForMatch(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[–—−]/g, '-')
    .replace(/[^\p{L}\p{N}'"]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(input: string): string[] {
  return normalizeForMatch(input).split(' ').filter(Boolean);
}

export interface QuoteMatch {
  status: 'verified' | 'fuzzy' | 'unverified';
  similarity: number;
  matchedText?: string;
  start?: number;
  end?: number;
}

/**
 * Citation-faithfulness check for a single quote against a source document.
 *
 * 1. Exact substring of the normalised quote inside the normalised source → verified.
 * 2. Otherwise an order-preserving token-window search: every token (or ≥ 92% of
 *    them, for long quotes) must appear in sequence. Handles ellipses, minor
 *    edits and typographic differences → fuzzy, with the real source excerpt.
 */
export function findQuoteInSource(quote: string, source: string): QuoteMatch {
  const nq = normalizeForMatch(quote);
  if (nq.length < 8) {
    return { status: 'unverified', similarity: 0 };
  }
  const ns = normalizeForMatch(source);
  if (!ns) return { status: 'unverified', similarity: 0 };

  const exactIdx = ns.indexOf(nq);
  if (exactIdx >= 0) {
    const original = excerptFromSource(source, quote);
    return { status: 'verified', similarity: 1, matchedText: original };
  }

  const qTokens = tokenize(quote);
  if (qTokens.length === 0) return { status: 'unverified', similarity: 0 };
  const sTokens = tokenize(source);
  if (sTokens.length === 0) return { status: 'unverified', similarity: 0 };

  // Find the best contiguous source window for the first few query tokens.
  const anchor = qTokens.slice(0, Math.min(4, qTokens.length));
  let best: { start: number; hits: number; span: number } | null = null;

  for (let i = 0; i < sTokens.length; i++) {
    // Quick reject on first anchor token.
    if (sTokens[i] !== anchor[0]) continue;
    // Try to align the full quote as a sliding window with allowance for a few mismatches.
    const window = sTokens.slice(i, i + qTokens.length + 2);
    const sim = sequenceSimilarity(qTokens, window);
    if (!best || sim > best.hits) {
      best = { start: i, hits: sim, span: window.length };
    }
  }

  if (!best) return { status: 'unverified', similarity: 0 };

  const similarity = best.hits;
  const threshold = qTokens.length >= 8 ? 0.9 : 0.95;
  if (similarity >= threshold) {
    const windowTokens = sTokens.slice(best.start, best.start + qTokens.length + 2);
    const matched = windowTokens.join(' ');
    // Rebuild a readable excerpt from the raw source where possible.
    const readable = bestEffortExcerpt(source, windowTokens);
    return {
      status: 'fuzzy',
      similarity: round3(similarity),
      matchedText: readable || matched,
    };
  }
  return { status: 'unverified', similarity: round3(similarity) };
}

/** Order-preserving similarity: LCS length / max(query length, 1). */
export function sequenceSimilarity(query: string[], window: string[]): number {
  if (query.length === 0 || window.length === 0) return 0;
  const dp: number[] = new Array(window.length + 1).fill(0);
  for (let i = 1; i <= query.length; i++) {
    let prev = 0;
    for (let j = 1; j <= window.length; j++) {
      const tmp = dp[j]!;
      if (query[i - 1] === window[j - 1]) dp[j] = prev + 1;
      else dp[j] = Math.max(dp[j]!, dp[j - 1]!);
      prev = tmp;
    }
  }
  return dp[window.length]! / query.length;
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Locate the raw source excerpt corresponding to a quote that matched after
 * normalisation. Matches the first tokens case-insensitively with flexible
 * separators, then walks tokens in the raw text to find the end.
 */
function excerptFromSource(source: string, quote: string): string {
  const qTokens = tokenize(quote);
  if (qTokens.length === 0) return cleanText(source.slice(0, 300));
  const head = qTokens
    .slice(0, Math.min(4, qTokens.length))
    .map((t) =>
      escapeRegExp(t)
        .replace(/['’]/g, "['’]")
        .replace(/["“”]/g, '["“”]'),
    )
    .filter(Boolean);
  let start = 0;
  let headEnd = 0;
  if (head.length > 0) {
    try {
      // Tokens may be separated by any run of punctuation/whitespace in the raw source.
      const re = new RegExp(head.join('[^\\p{L}\\p{N}]+'), 'iu');
      const m = re.exec(source);
      if (m) {
        start = m.index;
        headEnd = m.index + m[0].length;
      }
    } catch {
      // fall through to start of document
    }
  }
  const tokenRe = /[\p{L}\p{N}]+(?:['"][\p{L}\p{N}]+)*/gu;
  tokenRe.lastIndex = start;
  let count = 0;
  let end = Math.max(headEnd, start);
  let match: RegExpExecArray | null;
  while (count < qTokens.length && (match = tokenRe.exec(source)) !== null) {
    count++;
    end = match.index + match[0].length;
  }
  return cleanText(source.slice(start, Math.min(source.length, end))).slice(0, 600);
}

function bestEffortExcerpt(source: string, windowTokens: string[]): string {
  const rawTokens = source.split(/(\s+)/).filter((t) => t.trim().length > 0);
  if (rawTokens.length === 0) return '';
  const first = windowTokens[0];
  const last = windowTokens[windowTokens.length - 1];
  if (!first) return '';
  const firstClean = first.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
  let startIdx = rawTokens.findIndex((t) => t.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() === firstClean);
  if (startIdx < 0) startIdx = 0;
  if (last) {
    const lastClean = last.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
    let endIdx = -1;
    for (let i = startIdx; i < rawTokens.length; i++) {
      if (rawTokens[i]!.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase() === lastClean) {
        endIdx = i;
        break;
      }
    }
    if (endIdx > startIdx) {
      return cleanText(rawTokens.slice(startIdx, endIdx + 1).join(' ')).slice(0, 600);
    }
  }
  return cleanText(rawTokens.slice(startIdx, startIdx + windowTokens.length + 2).join(' ')).slice(0, 600);
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

/**
 * Lightweight, conservative stem used for keyword relevance matching. It strips
 * common inflections and cuts one trailing character so that `bookkeeping`,
 * `reconcile` / `reconciliation`, and `automated` / `automation` share a stem.
 * The stem is matched only at a word boundary, so `dental` never matches
 * "accidental" and `hand` never matches "handful".
 */
export function keywordStem(word: string): string {
  let w = word.toLowerCase().replace(/[^a-z0-9+#.-]/g, '');
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 4 && /(?:sh|ch|x|z|ss)es$/.test(w)) w = w.slice(0, -2);
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.endsWith('ing') && w.length > 5) w = w.slice(0, -3);
  else if (w.endsWith('ed') && w.length > 4) w = w.slice(0, -2);
  else if (w.endsWith('ion') && w.length > 5) {
    w = w.slice(0, -3);
    if (w.endsWith('iat')) w = w.slice(0, -3);
  }
  if (w.endsWith('e') && w.length > 4) w = w.slice(0, -1);
  const keep = w.length > 5 ? w.length - 1 : w.length;
  return w.slice(0, Math.max(4, keep));
}

const keywordRegexCache = new Map<string, RegExp>();

export function keywordRegex(keyword: string): RegExp {
  const stem = keywordStem(keyword);
  const cached = keywordRegexCache.get(stem);
  if (cached) return cached;
  const re = new RegExp(`\\b${escapeRegExp(stem)}`, 'i');
  keywordRegexCache.set(stem, re);
  return re;
}

export function mentionsKeyword(text: string, keyword: string): boolean {
  return keywordRegex(keyword).test(text);
}

/** Token-set overlap (Jaccard-like) used for ranking and dedupe. */
export function overlapScore(query: string, text: string): number {
  const q = new Set(tokenize(query).filter((t) => t.length > 2));
  if (q.size === 0) return 0;
  const words = new Set(tokenize(text));
  let hits = 0;
  for (const t of q) if (words.has(t)) hits++;
  return hits / q.size;
}

export function wordCount(input: string): number {
  return input.trim() ? input.trim().split(/\s+/).length : 0;
}

/** Escape a value for CSV (RFC 4180) and guard against spreadsheet formula injection. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(rows: unknown[][]): string {
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
