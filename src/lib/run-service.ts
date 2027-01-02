// Shared helpers for run-facing API routes: the run payload shape used by the
// hearing page poller, background scheduling, and exactly-once completion
// notification.

import { after } from 'next/server';
import { queryOne } from '@/lib/db';
import { getReportByRunId, listEvidenceByRun } from '@/lib/repo';
import { getQuotaSnapshot, type QuotaSnapshot } from '@/lib/usage';
import { notifyAuditComplete } from '@/lib/account';
import type {
  EvidenceRow,
  PlanId,
  ReportRecord,
  RunRecord,
  RunStatus,
} from '@/lib/types';

export interface RunEntitlements {
  plan: PlanId;
  exports: boolean;
  share: boolean;
  share_url: string | null;
}

export interface RunPayload {
  run: RunRecord;
  report: ReportRecord | null;
  evidence: EvidenceRow[];
  entitlements: RunEntitlements;
}

/**
 * Assemble everything the hearing page needs. `report` is only returned once
 * the run is completed; evidence is returned progressively so the transcript
 * can show what has been collected so far.
 */
export async function buildRunPayload(run: RunRecord, userId: string): Promise<RunPayload> {
  const [report, evidence, quota] = await Promise.all([
    run.status === 'completed' ? getReportByRunId(run.id) : Promise.resolve(null),
    listEvidenceByRun(run.id),
    getQuotaSnapshot(userId),
  ]);
  return {
    run,
    report,
    evidence,
    entitlements: {
      plan: quota.plan,
      exports: quota.limits.exports,
      share: quota.limits.shareLinks,
      share_url: run.share_enabled && run.share_token ? `/share/${run.share_token}` : null,
    },
  };
}

export function publicQuota(quota: QuotaSnapshot) {
  return {
    plan: quota.plan,
    plan_name: quota.limits.name,
    audits_used: quota.auditsUsed,
    audits_limit: quota.auditsLimit,
    audits_remaining: quota.auditsRemaining,
    credit_balance: quota.creditBalance,
    global_free_used: quota.globalFreeUsed,
    global_free_limit: quota.globalFreeLimit,
    global_free_remaining: quota.globalFreeRemaining,
    active_cases: quota.activeCases,
    max_active_cases: quota.maxActiveCases,
    can_create_case: quota.canCreateCase,
    can_run_audit: quota.canRunAudit,
    period_start: quota.periodStart,
    period_end: quota.periodEnd,
    period_source: quota.periodSource,
    exports: quota.limits.exports,
    share_links: quota.limits.shareLinks,
    debate_rounds: quota.limits.debateRounds,
    max_evidence: quota.limits.maxEvidence,
  };
}

/**
 * Run a task after the response has been sent, using Next's `after()` when
 * inside a request scope and a plain detached promise otherwise (tests).
 */
export function scheduleBackground(task: () => Promise<void>): void {
  const wrapped = async (): Promise<void> => {
    try {
      await task();
    } catch (err) {
      console.error('[background] task failed:', err instanceof Error ? err.message : err);
    }
  };
  try {
    after(() => wrapped());
  } catch {
    void wrapped();
  }
}

/**
 * Send the "verdict ready" email at most once per run, claiming the send with
 * a conditional product_events insert so concurrent ticks cannot both send.
 */
export async function notifyRunCompleteOnce(run: RunRecord): Promise<void> {
  if (run.status !== 'completed') return;
  const claimed = await queryOne<{ id: string }>(
    `insert into product_events (user_id, name, props)
     select $1, 'audit_email_queued', $2::jsonb
      where not exists (
        select 1 from product_events where name = 'audit_email_queued' and props->>'run_id' = $3
      )
     returning id`,
    [run.user_id, JSON.stringify({ run_id: run.id }), run.id],
  );
  if (!claimed) return;
  const [report, user] = await Promise.all([
    getReportByRunId(run.id),
    queryOne<{ email: string; name: string }>(`select email, name from users where id = $1`, [run.user_id]),
  ]);
  if (!report || !user) return;
  await notifyAuditComplete({
    userId: run.user_id,
    email: user.email,
    name: user.name,
    caseTitle: report.report?.case?.title || run.title,
    verdict: report.verdict,
    score: report.score,
    runId: run.id,
  });
}

export function isTerminalStatus(status: RunStatus): boolean {
  return status === 'completed' || status === 'failed' || status === 'cancelled';
}
