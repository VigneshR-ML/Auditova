// URL canonicalisation and display helpers (client-safe).

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'gclid',
  'fbclid',
  'mc_cid',
  'mc_eid',
  'ref',
  'ref_src',
  'ref_url',
  'source',
  's',
]);

export function safeUrl(raw: string): URL | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return u;
  } catch {
    return null;
  }
}

export function canonicalUrl(raw: string): string {
  const u = safeUrl(raw);
  if (!u) return raw.trim();
  u.hash = '';
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, '');
  u.protocol = 'https:';
  if (u.port === '80' || u.port === '443') u.port = '';
  const keep: [string, string][] = [];
  u.searchParams.forEach((value, key) => {
    if (!TRACKING_PARAMS.has(key.toLowerCase())) keep.push([key, value]);
  });
  keep.sort(([a], [b]) => a.localeCompare(b));
  const params = new URLSearchParams();
  for (const [k, v] of keep) params.append(k, v);
  const qs = params.toString();
  u.search = qs ? `?${qs}` : '';
  if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
  return u.toString();
}

export function hostOf(raw: string): string {
  const u = safeUrl(raw);
  return u ? u.hostname.replace(/^www\./, '') : '';
}

export function isRedditUrl(raw: string): boolean {
  return /(^|\.)reddit\.com$/i.test(hostOf(raw));
}

export function isHnUrl(raw: string): boolean {
  return hostOf(raw) === 'news.ycombinator.com';
}

export function isGitHubUrl(raw: string): boolean {
  return hostOf(raw) === 'github.com';
}

/** Trim a long URL for display without breaking it in the middle of the scheme. */
export function displayUrl(raw: string, max = 48): string {
  try {
    const u = new URL(raw);
    const display = `${u.hostname.replace(/^www\./, '')}${u.pathname === '/' ? '' : u.pathname}`;
    return display.length > max ? `${display.slice(0, max - 1)}…` : display;
  } catch {
    return raw.length > max ? `${raw.slice(0, max - 1)}…` : raw;
  }
}

/** Resolve a possibly-relative redirect path to a same-origin path only. */
export function safeNextPath(next: string | null | undefined, fallback = '/dashboard'): string {
  if (!next) return fallback;
  if (!next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  return next;
}
