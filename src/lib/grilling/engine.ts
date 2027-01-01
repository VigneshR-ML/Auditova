// Grilling state machine: frontier computation, frontier-batched rounds,
// recommendation acceptance, dynamic follow-up nodes for vague answers and
// completion into the Validated Idea Brief. Pure functions — persistence lives
// in `store.ts`.

import type {
  GrillAnswerRecord,
  GrillField,
  GrillQuestion,
  GrillRoundRecord,
  IdeaBrief,
} from '@/lib/types';
import {
  CORE_NODES,
  ESCALATIONS,
  FIELD_META,
  FOLLOW_UP_ASKS,
  type GrillNode,
} from './tree';
import {
  capitalize,
  firstSentence,
  inferChannel,
  inferCompetitors,
  inferFounderAdvantage,
  inferIcp,
  inferPainSentence,
  inferPricing,
  inferStageGeo,
  inferWorkaround,
  short,
} from './extract';
import { compileBrief, looksUnresolved, resolvedValues } from './brief';

export class GrillError extends Error {
  constructor(
    public readonly code: 'NO_OPEN_ROUND' | 'GRILL_COMPLETE' | 'NO_ANSWERS' | 'INVALID_SESSION',
    message: string,
    public readonly status = 400,
  ) {
    super(message);
    this.name = 'GrillError';
  }
}

const ACCEPT_RE =
  /^(?:yes|y|yeah|yep|yup|sure|ok|okay|agree|agreed|correct|right|recommended|use (?:the )?recommend(?:ed|ation)?|i agree|sounds good|do it|accept|accepted)[\s.!]*$/i;
const VAGUE_RE =
  /^(?:not sure|unsure|idk|i don'?t know|dunno|no idea|maybe|possibly|tbd|tba|n\/?a|skip|pass|no|none|nothing|nil|null)[\s.!]*$/i;

/** "yes" (or equivalent) accepts the recommendation shown for the question. */
export function isAccept(text: string): boolean {
  return ACCEPT_RE.test(String(text || '').trim());
}

/** Answers too thin to research against become follow-up questions next round. */
export function isVagueAnswer(text: string, field: GrillField): boolean {
  const t = String(text || '').trim();
  if (!t) return true;
  if (VAGUE_RE.test(t)) return true;
  const words = t.split(/\s+/).filter(Boolean);
  const minWords = field === 'stage_geo' || field === 'founder_advantage' || field === 'riskiest_assumption' ? 3 : 4;
  if (words.length < minWords) return true;
  if (/^(?:not sure|unsure|no idea|don'?t know|idk|dunno|maybe|tbd)\b/i.test(t)) return true;
  return false;
}

export function createInitialTree(): GrillNode[] {
  return CORE_NODES.map((n) => ({
    id: n.id,
    field: n.field,
    kind: 'core',
    prereqs: [...n.prereqs],
    status: 'pending',
  }));
}

/** Pending nodes whose prerequisites are all resolved — the questions askable now. */
export function openFrontier(tree: GrillNode[]): GrillNode[] {
  const resolved = new Set(tree.filter((n) => n.status === 'resolved').map((n) => n.id));
  return tree.filter((n) => n.status === 'pending' && n.prereqs.every((p) => resolved.has(p)));
}

function contextValue(tree: GrillNode[], field: GrillField, max: number): string {
  const v = resolvedValues(tree)[field];
  return v ? short(v.replace(/\s+/g, ' '), max) : 'not set';
}

/** Recommended answer for a node given what has already been settled. */
export function recommendFor(node: GrillNode, tree: GrillNode[], idea: string): string {
  const field = node.field;
  if (node.kind === 'follow_up') return ESCALATIONS[field];
  const vals = resolvedValues(tree);
  switch (field) {
    case 'icp': {
      const icp = inferIcp(idea);
      return icp
        ? `${capitalize(icp)} — the buyer who feels this pain and controls the budget.`
        : 'Not yet narrowed — interview 10 potential buyers to confirm the exact role, company type, and buying trigger.';
    }
    case 'pain': {
      const pain = inferPainSentence(idea);
      const wa = inferWorkaround(idea);
      return `${pain}\nWorkaround: ${wa ?? 'Not established yet — unknown what buyers do today; research must check.'}`;
    }
    case 'solution': {
      const s = firstSentence(idea, 240);
      return s.length >= 20
        ? s
        : 'One end-to-end workflow that removes the manual workaround for the ICP — ship the smallest sellable version first.';
    }
    case 'stage_geo': {
      const sg = inferStageGeo(idea);
      return `${sg.stage ?? 'Idea stage'}; ${sg.geography ?? 'geography not specified — confirm your first market'}`;
    }
    case 'founder_advantage':
      return (
        inferFounderAdvantage(idea) ??
        'No structural founder advantage identified yet — assume none and let speed of learning be the edge.'
      );
    case 'pricing': {
      const p = inferPricing(idea);
      return p
        ? `${p} — paid up front, benchmarked against the alternatives in research.`
        : 'Not yet set — run a paid pilot priced against the current workaround; benchmark competitors before locking a number.';
    }
    case 'competitors': {
      const c = inferCompetitors(idea);
      return c.length
        ? c.join('; ')
        : 'Current workaround (manual process or spreadsheets); incumbent tools the buyer already uses';
    }
    case 'distribution': {
      const ch = inferChannel(idea);
      const icp = short(vals.icp ?? inferIcp(idea) ?? 'the ICP', 60);
      return ch
        ? `${capitalize(ch)} — test it with 20 ${icp} conversations before broadening.`
        : `Direct outreach to ${icp} in communities where they already ask for help — test one channel with 20 conversations before broadening.`;
    }
    case 'risks':
      return 'No specific technical or regulatory risk named yet — prove the core workflow manually before automating it';
    case 'wtp_evidence':
      return 'Nothing yet — treat willingness to pay as unproven and test it with a paid-pilot commitment.';
    case 'retention':
      return 'Assume the need recurs only when the trigger event happens; validate repeat usage during the pilot.';
    case 'riskiest_assumption': {
      const price = inferPricing(idea);
      const icp = short(vals.icp ?? inferIcp(idea) ?? 'the ICP', 50);
      return `Buyers (${icp}) will switch from their current workaround and pay${price ? ` ${price}` : ''} — test a paid-pilot commitment first.`;
    }
    case 'claims': {
      const icp = short(vals.icp ?? inferIcp(idea) ?? 'the target customer', 50);
      const sol = short(vals.solution ?? firstSentence(idea), 70);
      const price = inferPricing(idea) ?? 'the stated price';
      return [
        `${capitalize(icp)} feel this problem acutely enough to change how they work today`,
        `Buyers will pay ${price} for ${sol}`,
        'Existing alternatives leave a real gap that the current workaround does not close',
      ].join('\n');
    }
    default:
      return ESCALATIONS[field];
  }
}

const YES_HINT = 'Reply **yes** to accept the recommendation, or write your own answer.';

export function bodyFor(node: GrillNode, tree: GrillNode[], _idea: string): string {
  const field = node.field;
  if (node.kind === 'follow_up') {
    const parent = tree.find((n) => n.id === node.parent);
    const raw = parent?.resolved_value ? short(parent.resolved_value.replace(/\s+/g, ' '), 160) : 'a short answer';
    return `You answered: “${raw}” — that is too thin to research against. ${FOLLOW_UP_ASKS[field]} ${YES_HINT}`;
  }
  const ctx = (f: GrillField, max = 110) => contextValue(tree, f, max);
  let body = '';
  switch (field) {
    case 'icp':
      body =
        'Who exactly pays, and who feels the pain? Name the role, the kind of company, its size, and the trigger that starts the search.';
      break;
    case 'pain':
      body =
        'What is the acute, recurring pain for that buyer, and what do they do about it today (spreadsheet, manual work, another tool, or nothing)? Answer in two lines: the pain, then “Workaround: …”.';
      break;
    case 'solution':
      body =
        'What is the one thing your product does that the current workaround cannot? Keep it to the smallest wedge you can ship and sell first.';
      break;
    case 'stage_geo':
      body =
        'What stage are you at (idea, prototype, live, revenue), and which country or city will you sell in first? Answer as “stage; geography”.';
      break;
    case 'founder_advantage':
      body =
        'Why are you the right person to build this — any unfair access, expertise, audience, or distribution? If none, say so and it will be treated as a risk.';
      break;
    case 'pricing':
      body = `Working assumption — ICP: ${ctx('icp')}; pain: ${ctx('pain', 90)}. What price, billing period, and unit would you charge, and what suggests this buyer already pays for the workaround or a substitute?`;
      break;
    case 'competitors':
      body = `Working assumption — solution: ${ctx('solution', 90)}; pain: ${ctx('pain', 90)}. Who or what else solves this today — including spreadsheets, manual work, or doing nothing?`;
      break;
    case 'distribution':
      body = `Working assumption — ICP: ${ctx('icp')}. Where can you reach these buyers repeatedly, and why will they answer? Name the first channel and message.`;
      break;
    case 'risks':
      body = `Working assumption — solution: ${ctx('solution', 90)}. What technical or operational failure mode could stop this working in production (data access, regulation, accuracy, supply), and how would you find out cheaply?`;
      break;
    case 'wtp_evidence':
      body = `Working assumption — pricing: ${ctx('pricing')}. What have you actually seen that makes you believe they will pay — pre-orders, letters of intent, paid pilots — or nothing yet?`;
      break;
    case 'retention':
      body = `Working assumption — pricing: ${ctx('pricing')}. Why will they keep paying? Is this a recurring need, and how often does it recur?`;
      break;
    case 'claims':
      body = `Working assumption — pricing: ${ctx('pricing')}; competitors: ${ctx('competitors')}. List every factual claim you are relying on (market size, budgets, competitor gaps, growth) that must be true.`;
      break;
    case 'riskiest_assumption':
      body = `Working assumption — pain: ${ctx('pain', 90)}; pricing: ${ctx('pricing')}; distribution: ${ctx('distribution', 90)}. Which single assumption would kill this idea fastest if it were false?`;
      break;
    default:
      body = FOLLOW_UP_ASKS[field];
  }
  return `${body} ${YES_HINT}`;
}

/** Build the next frontier round (or null when every branch is resolved). */
export function buildRound(tree: GrillNode[], idea: string, roundNumber: number): GrillRoundRecord | null {
  const frontier = openFrontier(tree);
  if (frontier.length === 0) return null;
  const questions: GrillQuestion[] = frontier.map((node, i) => {
    const title =
      node.kind === 'follow_up' ? `Clarify ${FIELD_META[node.field].label.toLowerCase()}` : FIELD_META[node.field].title;
    const body = bodyFor(node, tree, idea);
    const recommended = recommendFor(node, tree, idea);
    return {
      id: node.id,
      title,
      body,
      recommended,
      markdown: `❓ **Q${i + 1}** - **${title}**: ${body}\n\n➡️ ${recommended}`,
    };
  });
  return {
    round: roundNumber,
    node_ids: frontier.map((n) => n.id),
    questions,
    answers: null,
    created_at: new Date().toISOString(),
    completed_at: null,
  };
}

export function startGrill(idea: string): { tree: GrillNode[]; rounds: GrillRoundRecord[] } {
  const tree = createInitialTree();
  const round = buildRound(tree, idea, 1);
  return { tree, rounds: round ? [round] : [] };
}

export function openRoundOf(rounds: GrillRoundRecord[]): GrillRoundRecord | null {
  const last = rounds[rounds.length - 1];
  return last && last.answers === null ? last : null;
}

export interface GrillAdvanceResult {
  tree: GrillNode[];
  rounds: GrillRoundRecord[];
  answers: Record<string, GrillAnswerRecord>;
  brief: IdeaBrief | null;
  completed: boolean;
}

/**
 * Apply the founder's answers to the open round. Each frontier question is
 * settled: "yes" accepts the recommendation, vague answers spawn one dynamic
 * follow-up node (asked next round), and settled decisions push the frontier
 * outward until no branches remain.
 */
export function applyRoundAnswers(
  treeIn: GrillNode[],
  roundsIn: GrillRoundRecord[],
  existingAnswers: Record<string, GrillAnswerRecord>,
  answersInput: Record<string, string>,
  idea: string,
  nowIso: string = new Date().toISOString(),
): GrillAdvanceResult {
  const open = openRoundOf(roundsIn);
  if (!open) throw new GrillError('NO_OPEN_ROUND', 'There are no open questions to answer.', 409);

  const rounds: GrillRoundRecord[] = roundsIn.map((r) => ({
    ...r,
    node_ids: [...r.node_ids],
    questions: r.questions.map((q) => ({ ...q })),
    answers: r.answers ? { ...r.answers } : r.answers,
  }));
  const openCopy = rounds[rounds.length - 1]!;
  const tree: GrillNode[] = treeIn.map((n) => ({ ...n, prereqs: [...n.prereqs] }));
  const byId = new Map(tree.map((n) => [n.id, n]));
  const answers: Record<string, GrillAnswerRecord> = { ...existingAnswers };
  const roundAnswers: Record<string, GrillAnswerRecord> = {};
  let provided = 0;

  for (const q of openCopy.questions) {
    const node = byId.get(q.id);
    if (!node) continue;
    const supplied = String(answersInput[q.id] ?? '').trim();
    if (supplied) provided++;
    const raw = supplied || 'not sure';
    const accepted = isAccept(raw);
    let value = accepted ? q.recommended : raw;
    let unresolved = false;
    let followUpId: string | undefined;

    if (!accepted && node.kind !== 'follow_up' && isVagueAnswer(raw, node.field)) {
      followUpId = `follow_${node.id}_1`;
      if (!byId.has(followUpId)) {
        const follow: GrillNode = {
          id: followUpId,
          field: node.field,
          kind: 'follow_up',
          parent: node.id,
          prereqs: [],
          status: 'pending',
          created_round: openCopy.round,
        };
        tree.push(follow);
        byId.set(followUpId, follow);
      }
      node.status = 'resolved';
      node.resolved_value = raw;
      node.unresolved = false;
      node.round_resolved = openCopy.round;
    } else if (!accepted && node.kind === 'follow_up' && isVagueAnswer(raw, node.field)) {
      // A follow-up stays vague: settle it with the escalated assumption and flag it unresolved.
      value = ESCALATIONS[node.field];
      unresolved = true;
      node.status = 'resolved';
      node.resolved_value = value;
      node.unresolved = true;
      node.round_resolved = openCopy.round;
    } else {
      unresolved = looksUnresolved(value);
      node.status = 'resolved';
      node.resolved_value = value;
      node.unresolved = unresolved;
      node.round_resolved = openCopy.round;
    }

    const record: GrillAnswerRecord = {
      answer: raw,
      accepted_recommendation: accepted,
      resolved_value: value,
      unresolved,
      round: openCopy.round,
      at: nowIso,
      ...(followUpId ? { follow_up_id: followUpId } : {}),
    };
    roundAnswers[node.id] = record;
    answers[node.id] = record;
  }

  if (provided === 0) throw new GrillError('NO_ANSWERS', 'Answer at least one open question.', 400);

  openCopy.answers = roundAnswers;
  openCopy.completed_at = nowIso;

  const next = buildRound(tree, idea, openCopy.round + 1);
  let brief: IdeaBrief | null = null;
  let completed = false;
  if (next) {
    rounds.push(next);
  } else {
    completed = true;
    brief = compileBrief(tree, idea, new Date(nowIso));
  }
  return { tree, rounds, answers, brief, completed };
}
