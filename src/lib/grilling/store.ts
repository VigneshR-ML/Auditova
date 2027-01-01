// Persistence for grilling sessions. Server-only.

import { queryOne } from '@/lib/db';
import { iso } from '@/lib/repo';
import type {
  GrillAnswerRecord,
  GrillRoundRecord,
  GrillSessionView,
  GrillStatus,
  IdeaBrief,
} from '@/lib/types';
import type { GrillNode } from './tree';
import { startGrill } from './engine';

export interface GrillSessionRecord {
  id: string;
  user_id: string;
  case_id: string | null;
  idea_text: string;
  tree: GrillNode[];
  rounds: GrillRoundRecord[];
  answers: Record<string, GrillAnswerRecord>;
  brief: IdeaBrief | null;
  status: GrillStatus;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

const UUID_RE = /^[0-9a-f-]{36}$/i;

export function isGrillUuid(value: string): boolean {
  return UUID_RE.test(value);
}

const GRILL_COLUMNS = `id, user_id, case_id, idea_text, decision_tree, rounds, answers, brief, status,
  completed_at, created_at, updated_at`;

function mapGrillRow(row: Record<string, any>): GrillSessionRecord {
  return {
    id: row.id,
    user_id: row.user_id,
    case_id: row.case_id ?? null,
    idea_text: row.idea_text ?? '',
    tree: Array.isArray(row.decision_tree) ? (row.decision_tree as GrillNode[]) : [],
    rounds: Array.isArray(row.rounds) ? (row.rounds as GrillRoundRecord[]) : [],
    answers: row.answers && typeof row.answers === 'object' ? (row.answers as Record<string, GrillAnswerRecord>) : {},
    brief: row.brief && typeof row.brief === 'object' ? (row.brief as IdeaBrief) : null,
    status: row.status as GrillStatus,
    created_at: iso(row.created_at) ?? new Date(0).toISOString(),
    updated_at: iso(row.updated_at) ?? new Date(0).toISOString(),
    completed_at: iso(row.completed_at),
  };
}

export function toGrillView(rec: GrillSessionRecord): GrillSessionView {
  const resolved = rec.tree.filter((n) => n.status === 'resolved').length;
  const last = rec.rounds[rec.rounds.length - 1];
  const current = rec.status === 'active' && last && last.answers === null ? last : null;
  return {
    id: rec.id,
    user_id: rec.user_id,
    case_id: rec.case_id,
    idea_text: rec.idea_text,
    status: rec.status,
    rounds: rec.rounds,
    current_round: current,
    brief: rec.brief,
    progress: { resolved, total: rec.tree.length },
    created_at: rec.created_at,
    updated_at: rec.updated_at,
    completed_at: rec.completed_at,
  };
}

export async function getGrillSession(id: string, userId: string): Promise<GrillSessionRecord | null> {
  if (!isGrillUuid(id)) return null;
  const row = await queryOne(`select ${GRILL_COLUMNS} from grill_sessions where id = $1 and user_id = $2`, [id, userId]);
  return row ? mapGrillRow(row) : null;
}

export async function createGrillSession(userId: string, idea: string): Promise<GrillSessionRecord> {
  const { tree, rounds } = startGrill(idea);
  const row = await queryOne(
    `insert into grill_sessions (user_id, idea_text, decision_tree, rounds)
     values ($1, $2, $3::jsonb, $4::jsonb)
     returning ${GRILL_COLUMNS}`,
    [userId, idea, JSON.stringify(tree), JSON.stringify(rounds)],
  );
  if (!row) throw new Error('Could not create grilling session');
  return mapGrillRow(row);
}

export async function saveGrillSession(rec: GrillSessionRecord): Promise<GrillSessionRecord> {
  const row = await queryOne(
    `update grill_sessions
        set decision_tree = $3::jsonb, rounds = $4::jsonb, answers = $5::jsonb, brief = $6::jsonb,
            status = $7, case_id = $8, completed_at = $9, updated_at = now()
      where id = $1 and user_id = $2
      returning ${GRILL_COLUMNS}`,
    [
      rec.id,
      rec.user_id,
      JSON.stringify(rec.tree),
      JSON.stringify(rec.rounds),
      JSON.stringify(rec.answers),
      JSON.stringify(rec.brief),
      rec.status,
      rec.case_id,
      rec.completed_at,
    ],
  );
  if (!row) throw new Error('Could not save grilling session');
  return mapGrillRow(row);
}
