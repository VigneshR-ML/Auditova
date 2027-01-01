// Pure brief helpers: answer parsing, unresolved detection, Validated Idea
// Brief compilation, and the case-filing mapping. Safe on client and server.

import type { CaseInput, GrillField, IdeaBrief } from '@/lib/types';
import {
  FIELD_META,
  FIELD_ORDER,
  type GrillNode,
} from './tree';
import {
  capitalize,
  clampText,
  extractUrls,
  firstSentence,
  inferChannel,
  inferCompetitors,
  inferIcp,
  inferPricing,
  inferStageGeo,
  inferWorkaround,
  short,
} from './extract';

const UNRESOLVED_RE =
  /\b(not yet|unproven|not confirmed|not settled|unknown|unvalidated|assume the pain is unverified|assume the wedge is unproven|assume none|no founder advantage|no channel validated|no competitor named|no specific risk|not established|not specified|not narrowed|to be confirmed|tbd|unresolved|not sure|no idea|still unsure)\b/i;

export function looksUnresolved(text: string): boolean {
  return UNRESOLVED_RE.test(String(text || ''));
}

/** Split an answer into list items. Lists may be newline/semicolon (and optionally comma) separated. */
export function parseList(text: string, splitCommas = false): string[] {
  const cleaned = String(text || '')
    .replace(/^\s*(?:[-*•]|\d+[.)])\s*/gm, '')
    .trim();
  if (!cleaned) return [];
  let parts: string[];
  if (/\n|;/.test(cleaned)) parts = cleaned.split(/[\n;]+/);
  else if (splitCommas && /,/.test(cleaned)) parts = cleaned.split(/,\s*/);
  else parts = [cleaned];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const v = part
      .trim()
      .replace(/^[•\-*]\s*/, '')
      .replace(/[.\s]+$/, '');
    if (!v) continue;
    const key = v.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

/** Split a pain answer into the problem statement and today's workaround. */
export function splitPain(text: string): { problem: string; workaround: string } {
  const raw = String(text || '').trim();
  if (!raw) {
    return { problem: 'Not established — pain was not confirmed in the interview.', workaround: 'Not established.' };
  }
  const labelled = raw.match(/workaround\s*[:\-–]\s*([\s\S]+)$/i);
  if (labelled && labelled.index !== undefined) {
    const problem = raw.slice(0, labelled.index).replace(/[\s,;.\-–]+$/g, '').trim();
    const workaround = labelled[1]!.trim();
    return {
      problem: problem || raw,
      workaround: workaround || 'Not established — research will check what buyers do today.',
    };
  }
  const lines = raw
    .split(/\n+/)
    .map((s) => s.replace(/^(?:pain|problem)\s*[:\-–]\s*/i, '').trim())
    .filter(Boolean);
  if (lines.length >= 2) {
    return { problem: lines[0]!, workaround: lines.slice(1).join(' ') };
  }
  return { problem: raw, workaround: 'Not established — research will check what buyers do today.' };
}

export function nodeValue(tree: GrillNode[], field: GrillField): string | undefined {
  let core: string | undefined;
  let follow: string | undefined;
  for (const n of tree) {
    if (n.field !== field || n.status !== 'resolved') continue;
    if (n.kind === 'follow_up') follow = n.resolved_value;
    else core = n.resolved_value;
  }
  return follow ?? core;
}

export function resolvedValues(tree: GrillNode[]): Partial<Record<GrillField, string>> {
  const out: Partial<Record<GrillField, string>> = {};
  for (const field of FIELD_ORDER) {
    const v = nodeValue(tree, field);
    if (v !== undefined) out[field] = v;
  }
  return out;
}

/** Compile the Validated Idea Brief from a fully resolved tree. */
export function compileBrief(tree: GrillNode[], idea: string, now: Date = new Date()): IdeaBrief {
  const icp = nodeValue(tree, 'icp') ?? 'Unresolved — ICP was not confirmed.';
  const painRaw = nodeValue(tree, 'pain') ?? '';
  const pain = splitPain(painRaw);
  const stageGeo = nodeValue(tree, 'stage_geo') ?? '';
  const [stagePart, ...geoParts] = stageGeo.split(';');
  const stage = (stagePart ?? '').trim() || 'Idea stage';
  const geography = geoParts.join(';').trim() || 'Not specified';
  const solution = nodeValue(tree, 'solution') ?? firstSentence(idea);
  const pricing = nodeValue(tree, 'pricing') ?? 'Not yet set — validate pricing before building.';
  const competitors = parseList(nodeValue(tree, 'competitors') ?? '', true);
  const distribution = nodeValue(tree, 'distribution') ?? 'No channel validated yet.';
  const risks = parseList(nodeValue(tree, 'risks') ?? '', false);
  const keyClaims = parseList(nodeValue(tree, 'claims') ?? '', false);
  const founderAdvantage =
    nodeValue(tree, 'founder_advantage') ??
    'No structural founder advantage identified yet — assume none and let speed of learning be the edge.';

  const unresolved: string[] = [];
  const seen = new Set<string>();
  for (const field of FIELD_ORDER) {
    const val = nodeValue(tree, field);
    if (!val || !looksUnresolved(val)) continue;
    const entry = `${FIELD_META[field].label}: ${short(val.replace(/\s+/g, ' '), 280)}`;
    const key = entry.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unresolved.push(entry);
  }

  return {
    icp: short(icp, 400),
    problem: short(pain.problem, 600),
    current_workaround: short(pain.workaround, 600),
    solution: short(solution, 600),
    pricing: short(pricing, 400),
    competitors: competitors.slice(0, 12).map((c) => short(c, 160)),
    distribution: short(distribution, 400),
    key_claims: keyClaims.slice(0, 12).map((c) => short(c, 240)),
    risks: risks.slice(0, 12).map((r) => short(r, 240)),
    stage: short(stage, 120),
    geography: short(geography, 120),
    founder_advantage: short(founderAdvantage, 800),
    wtp_evidence: nodeValue(tree, 'wtp_evidence') ? short(nodeValue(tree, 'wtp_evidence')!, 400) : undefined,
    retention: nodeValue(tree, 'retention') ? short(nodeValue(tree, 'retention')!, 400) : undefined,
    riskiest_assumption: nodeValue(tree, 'riskiest_assumption')
      ? short(nodeValue(tree, 'riskiest_assumption')!, 400)
      : undefined,
    unresolved,
    generated_from: 'grill',
    generated_at: now.toISOString(),
  };
}

/** Deterministic brief for cases filed manually (no grilling session). */
export function deriveBriefFromCase(c: CaseInput): IdeaBrief {
  if (c.validated_brief) return c.validated_brief;
  const ideaText = [c.title, c.one_liner, c.description].filter(Boolean).join('. ');
  const stageGeo = inferStageGeo(ideaText);
  const channel = inferChannel(ideaText);
  const icp = c.customer?.trim() || inferIcp(ideaText) || 'Not specified in the filing';
  const price = c.price_point?.trim() || inferPricing(ideaText) || '';
  const solution = c.one_liner?.trim() || c.title?.trim() || firstSentence(ideaText);
  const pricing = price || 'Not specified in the filing — validate pricing before building.';
  const workaround = inferWorkaround(ideaText) || 'Not described in the filing — research will check what buyers use today.';
  const competitors = inferCompetitors(ideaText);
  const keyClaims = [
    `${capitalize(short(icp, 80))} feel this problem acutely enough to change how they work today`,
    `Buyers will pay ${price || 'the proposed price'} for ${short(solution, 90)}`,
    'Existing alternatives leave a gap the current workaround does not close',
  ];
  return {
    icp: short(icp, 400),
    problem: short(c.description?.trim() || c.one_liner?.trim() || 'Not specified in the filing', 600),
    current_workaround: short(workaround, 600),
    solution: short(solution, 600),
    pricing: short(pricing, 400),
    competitors,
    distribution: short(
      channel
        ? `${capitalize(channel)} — not yet validated for this filing.`
        : 'Not specified in the filing — no distribution channel named.',
      400,
    ),
    key_claims: keyClaims,
    risks: ['Technical and operational feasibility were not assessed in the filing'],
    stage: c.stage?.trim() || stageGeo.stage || 'Not specified',
    geography: c.geography?.trim() || stageGeo.geography || 'Not specified',
    founder_advantage:
      c.founder_advantage?.trim() || 'Not specified in the filing — no structural founder advantage claimed.',
    unresolved: [],
    generated_from: 'case',
  };
}

export function briefShortSolution(brief: IdeaBrief, max = 80): string {
  const sol = String(brief.solution || '').trim();
  if (sol) return short(sol, max);
  return short(brief.icp, max);
}

function cleanTitle(raw: string): string {
  let t = String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:a|an|the)\s+(?:tool|app|platform|service|software|product|saas|startup)\s+(?:that|which|to)\s+/i, '')
    .replace(/^(?:we(?:'re| are)?\s+(?:building|making|launching)|i(?:'m| am)?\s+building|i\s+want\s+to\s+build)\s+(?:a|an|the)?\s*/i, '')
    .trim();
  t = t.replace(/^[\s\-–—:]+|[\s\-.]+$/g, '');
  if (!t) t = 'Untitled idea';
  t = capitalize(t);
  return t.length > 90 ? `${t.slice(0, 89).trimEnd()}…` : t;
}

export function titleFromBrief(brief: IdeaBrief, idea: string): string {
  const fromSolution = cleanTitle(firstSentence(brief.solution || '', 100));
  if (fromSolution.length >= 3 && fromSolution !== 'Untitled idea') return fromSolution;
  const fromIdea = cleanTitle(firstSentence(idea, 100));
  if (fromIdea.length >= 3) return fromIdea;
  return 'Untitled idea';
}

/** Map a Validated Idea Brief + original pitch to the filing a case expects. */
export function briefToCaseInput(brief: IdeaBrief, idea: string, linksInput?: string[]): CaseInput {
  const links = (linksInput ?? extractUrls(idea)).slice(0, 25);
  const title = titleFromBrief(brief, idea);
  const solution = brief.solution?.trim() || firstSentence(idea);
  const oneLiner = clampText(solution, 10, 280, 'A founder idea validated through grilling.');
  const description = clampText(
    [
      `Original pitch: ${idea.trim()}`,
      '',
      'Validated Idea Brief',
      `ICP: ${brief.icp}`,
      `Problem: ${brief.problem}`,
      `Current workaround: ${brief.current_workaround}`,
      `Solution: ${brief.solution}`,
      `Pricing: ${brief.pricing}`,
      `Competitors: ${brief.competitors.length ? brief.competitors.join('; ') : 'None named'}`,
      `Distribution: ${brief.distribution}`,
      `Riskiest assumption: ${brief.riskiest_assumption ?? 'Not stated'}`,
      brief.unresolved.length ? `Unresolved: ${brief.unresolved.join(' | ')}` : '',
    ]
      .filter((line) => line !== undefined)
      .join('\n'),
    20,
    5000,
    'A founder idea validated through grilling.',
  );
  const priceMatch = inferPricing(brief.pricing);
  const pricePoint = short(priceMatch ?? brief.pricing ?? '', 120);
  const notes = ['Compiled from the founder grilling loop.'];
  if (brief.key_claims?.length) notes.push(`Key claims: ${brief.key_claims.join(' | ')}`);
  return {
    title,
    one_liner: oneLiner,
    description,
    customer: clampText(brief.icp, 2, 300, 'Not specified'),
    business_model: clampText(brief.pricing, 2, 300, 'Not yet defined — to validate'),
    price_point: pricePoint,
    stage: short(brief.stage || '', 80) || 'Not specified',
    geography: short(brief.geography || '', 120) || 'Not specified',
    founder_advantage: short(brief.founder_advantage || '', 1000),
    links,
    notes: short(notes.join('\n\n'), 3000),
    validated_brief: brief,
  };
}

/** Human-readable brief text for copy / download / display. */
export function briefToMarkdown(brief: IdeaBrief): string {
  const lines = [
    '# Validated Idea Brief',
    '',
    `**ICP:** ${brief.icp}`,
    `**Problem:** ${brief.problem}`,
    `**Current workaround:** ${brief.current_workaround}`,
    `**Solution:** ${brief.solution}`,
    `**Pricing:** ${brief.pricing}`,
    `**Competitors:** ${brief.competitors.length ? brief.competitors.join('; ') : 'None named'}`,
    `**Distribution:** ${brief.distribution}`,
    `**Stage / geography:** ${brief.stage} / ${brief.geography}`,
    `**Founder advantage:** ${brief.founder_advantage}`,
    '',
    '## Key claims to verify',
    ...(brief.key_claims.length ? brief.key_claims.map((c) => `- ${c}`) : ['- None stated']),
    '',
    '## Risks',
    ...(brief.risks.length ? brief.risks.map((r) => `- ${r}`) : ['- None stated']),
  ];
  if (brief.wtp_evidence) lines.push('', `**Willingness-to-pay evidence:** ${brief.wtp_evidence}`);
  if (brief.retention) lines.push(`**Retention:** ${brief.retention}`);
  if (brief.riskiest_assumption) lines.push(`**Riskiest assumption:** ${brief.riskiest_assumption}`);
  if (brief.unresolved.length) {
    lines.push('', '## Unresolved', ...brief.unresolved.map((u) => `- ${u}`));
  }
  return `${lines.join('\n')}\n`;
}
