// Deterministic extraction from a raw pitch. Used for recommendations and
// fallbacks — no model or API key is required for any value here.

const STOP_TAIL = /^(?:who|that|which|to|by|with|using|so|and|or)\b.*$/i;

export function sentences(text: string): string[] {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+|\s*[•·]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function firstSentence(text: string, max = 240): string {
  const first = sentences(text)[0] ?? String(text || '').trim();
  return clampText(first.replace(/^[-*\d.)\s]+/, ''), 12, max);
}

export function clampText(text: string, min: number, max: number, fallback = ''): string {
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) t = fallback;
  if (t.length < min) t = `${t}${' '.repeat(0)}`.trim();
  if (t.length > max) t = `${t.slice(0, max - 1).trimEnd()}…`;
  return t;
}

export function short(text: string | undefined, max: number): string {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(1, max - 1)).trimEnd()}…`;
}

export function capitalize(text: string): string {
  const t = String(text || '').trim();
  return t ? t[0]!.toUpperCase() + t.slice(1) : t;
}

function cleanPhrase(raw: string): string {
  let t = raw.replace(/\s+/g, ' ').trim().replace(/^the\s+/i, '').replace(/[.,;:!?]+$/g, '');
  t = t.replace(STOP_TAIL, '').trim();
  return t.length > 80 ? `${t.slice(0, 79).trimEnd()}…` : t;
}

export function inferIcp(idea: string): string | null {
  const text = String(idea || '');
  const patterns: RegExp[] = [
    /\b((?:(?:[a-z][a-z-]*\s+){0,3})(?:owners?|founders?|managers?|teams?|agencies|freelancers?|operators?|developers?|dentists?|recruiters?|realtors?|landlords?|consultants?|creators?|restaurants?|clinics|designers?))\b/i,
    /\b(?:for|targeting|aimed at|built for|designed for|serves?|helping)\s+([a-z0-9][a-z0-9\s&/'-]{2,80}?)(?=\s+(?:who|that|which|to|by|with|using|before|reduce|reduces|reducing|automate|automates|automating|track|tracks|manage|manages|save|saves|avoid|avoids|find|finds|create|creates|run|runs|build|builds|sell|sells|close|closes|flag|flags)\b|[,.!?;]|$)/i,
    /\bhelps?\s+([a-z0-9][a-z0-9\s&/'-]{2,45}?)\s+(?:who|that|to|by|manage|track|chase|automate|handle|reduce|save|get|avoid|find|create|run|build|sell|close|follow)\b/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (!m?.[1]) continue;
    const phrase = cleanPhrase(m[1]).replace(/^(?:helps?|helping|for|targeting)\s+/i, '').trim();
    // Trim trailing helper words that slipped in ("for small agencies who want" → "small agencies").
    const trimmed = phrase.replace(/\s+(?:who|that|which|to|looking|wanting|want|need|needing|trying)$/i, '').trim();
    if (trimmed.length >= 3 && trimmed.split(/\s+/).length <= 8) return trimmed;
  }
  return null;
}

export function inferWorkaround(idea: string): string | null {
  const text = String(idea || '');
  if (!text) return null;
  const re =
    /\b(spreadsheets?|excel|google sheets?|manually|by hand|manual|email(?:s|ing)?|whatsapp|phone calls?|sticky notes?|paper|quickbooks|xero|freshbooks|airtable|notion|zapier|calendar reminders?|reminders?|monday\.com|asana|trello|jira)\b/i;
  const list = sentences(text);
  const hit = list.find((s) => re.test(s));
  if (hit) return short(hit, 220);
  return null;
}

export function inferPainSentence(idea: string): string {
  const text = String(idea || '');
  // A pitch often describes the desired outcome without naming the pain.
  // Extract the object of a loss-reduction verb so the recommendation does
  // not promote the entire pitch into an established customer problem.
  const outcome = text.match(
    /\b(?:reduce|reducing|avoid|avoiding|prevent|preventing|eliminate|eliminating|cut|cutting)\s+([^,.!?;]+?)(?:\s+(?:with|using|through|by)\b|[,.!?;]|$)/i,
  );
  if (outcome?.[1]) return `Potential pain signal: avoidable ${outcome[1].trim()}. Validate the cost and current workaround with buyers.`;

  const workaround = inferWorkaround(text);
  if (workaround) return `Potential pain signal: buyers rely on this workaround — ${short(workaround, 180)}. Validate the cost and frequency with buyers.`;

  const explicitPain = sentences(text).find((sentence) =>
    /\b(?:pain|problem|costly|expensive|frustrat|manual|slow|late|missed|lost|risk|error|breakage|churn|unsold|overstock|understock|shortage|delay|burnout|hard to|struggle|struggling)\w*\b/i.test(sentence),
  );
  if (explicitPain) return short(explicitPain, 240);

  const first = firstSentence(text, 240);
  if (first.length >= 12) return `Pain is not explicit in the pitch. Validate this hypothesis: ${first}`;
  return 'The pain described in the pitch is not yet specific — name the moment it bites and what it costs.';
}

export function inferStageGeo(idea: string): { stage: string | null; geography: string | null } {
  const text = String(idea || '');
  const stageMatch = text.match(
    /\b(pre-?launch|idea stage|idea|concept|prototype|mvp|beta|launched|already live|live|early revenue|revenue|growing|scaling)\b/i,
  );
  const geoMatch = text.match(
    /\b(united states|usa|us|united kingdom|uk|canada|europe|eu|india|australia|germany|france|spain|brazil|singapore|uae|japan|global|worldwide|remote)\b/i,
  );
  const normGeo = geoMatch
    ? geoMatch[1]!.toLowerCase() === 'us' || geoMatch[1]!.toLowerCase() === 'usa'
      ? 'US'
      : geoMatch[1]!.toLowerCase() === 'uk'
        ? 'UK'
        : geoMatch[1]!.toLowerCase() === 'eu'
          ? 'Europe'
          : capitalize(geoMatch[1]!)
    : null;
  return { stage: stageMatch ? capitalize(stageMatch[1]!.toLowerCase()) : null, geography: normGeo };
}

export function inferFounderAdvantage(idea: string): string | null {
  const re = /\b(experience|experienced|background|worked at|former|previously|years in|expertise|network|audience|built and sold|domain expert|insider)\b/i;
  const hit = sentences(idea).find((s) => re.test(s));
  return hit ? short(hit, 240) : null;
}

export function inferPricing(idea: string): string | null {
  const text = String(idea || '');
  const m =
    text.match(/[$€£₹]\s?\d[\d,.]*(?:\s?(?:\/|per)\s?[a-z]+)?/i) ??
    text.match(/\b\d[\d,.]*\s?(?:usd|eur|gbp|inr|dollars?)(?:\s?(?:\/|per)\s?[a-z]+)?/i);
  return m ? m[0].trim() : null;
}

export function inferChannel(idea: string): string | null {
  const m = String(idea || '').match(
    /\b(seo|content marketing|content|tiktok|instagram|linkedin|facebook ads?|google ads?|cold email|cold outreach|outbound|marketplace|app store|product hunt|reddit|twitter|x|communities|partnerships?|referrals?|word of mouth|conferences?|direct sales|sales team)\b/i,
  );
  return m ? m[0].toLowerCase() : null;
}

const KNOWN_TOOLS = [
  'quickbooks', 'xero', 'freshbooks', 'wave', 'stripe', 'hubspot', 'salesforce', 'pipedrive', 'zoho',
  'notion', 'airtable', 'excel', 'google sheets', 'spreadsheets', 'zapier', 'shopify', 'calendly',
  'mailchimp', 'slack', 'jira', 'asana', 'trello', 'monday.com', 'clickup', 'intercom', 'zendesk',
  'canva', 'figma', 'sage', 'bill.com', 'expensify', 'ramp', 'brex', 'gusto', 'adp', 'docusign',
];

export function inferCompetitors(idea: string): string[] {
  const lower = String(idea || '').toLowerCase();
  const found: string[] = [];
  for (const tool of KNOWN_TOOLS) {
    if (new RegExp(`\\b${tool.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(lower)) {
      const label = tool === 'monday.com' ? 'Monday.com' : capitalize(tool);
      if (!found.includes(label)) found.push(label);
    }
  }
  return found.slice(0, 6);
}

export function extractUrls(text: string): string[] {
  const raw = String(text || '').match(/https?:\/\/[^\s<>"')\]]+/gi) ?? [];
  const out: string[] = [];
  for (const r of raw) {
    const cleaned = r.replace(/[.,;:!?]+$/g, '');
    try {
      const u = new URL(cleaned);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      if (!out.includes(cleaned)) out.push(cleaned);
    } catch {
      // ignore malformed URL
    }
  }
  return out;
}
