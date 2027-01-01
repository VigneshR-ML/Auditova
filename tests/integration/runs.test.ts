import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

vi.mock('next/headers', async () => {
  const { cookieJar } = await import('./helpers');
  return {
    cookies: async () => ({
      get: (name: string) => (name === 'auditova_session' && cookieJar.token ? { name, value: cookieJar.token } : undefined),
    }),
  };
});

import { closeDb, execute, query, queryOne } from '@/lib/db';
import { createCase } from '@/lib/case-service';
import { RunError, advanceRun, cancelRun, createAuditRun, getRunRecord } from '@/lib/pipeline/runner';
import { getQuotaSnapshot, refundAuditQuota } from '@/lib/usage';
import { POST as startAuditRoute } from '@/app/api/cases/[id]/audits/route';
import { POST as tickRoute } from '@/app/api/runs/[id]/tick/route';
import { POST as cancelRoute } from '@/app/api/runs/[id]/cancel/route';
import {
  authAs,
  createTestUser,
  insertCase,
  insertRun,
  jsonRequest,
  params,
  readJson,
  resetDb,
  sampleCaseInput,
  setSubscription,
  type ErrorLike,
} from './helpers';

async function expectRunError(p: Promise<unknown>, code: string, details?: Record<string, unknown>): Promise<RunError> {
  const err = await p.then(
    () => null,
    (e) => e,
  );
  expect(err).toBeInstanceOf(RunError);
  expect((err as RunError).code).toBe(code);
  if (details) expect((err as RunError).details).toMatchObject(details);
  return err as RunError;
}

async function charge(userId: string, n: number, createdAt?: string): Promise<void> {
  for (let i = 0; i < n; i++) {
    if (createdAt) {
      await execute(
        `insert into usage_events (user_id, kind, quantity, metadata, created_at) values ($1, 'audit_started', 1, '{"plan":"free"}'::jsonb, $2::timestamptz)`,
        [userId, createdAt],
      );
    } else {
      await execute(`insert into usage_events (user_id, kind, quantity, metadata) values ($1, 'audit_started', 1, '{"plan":"free"}'::jsonb)`, [
        userId,
      ]);
    }
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('audit run lifecycle, quota and snapshots (service layer)', () => {
  beforeAll(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('creates a queued run, charges one audit, snapshots the Free budget and blocks a concurrent hearing', async () => {
    const user = await createTestUser();
    const kase = await createCase(user.id, sampleCaseInput());

    const run = await createAuditRun(user.id, kase.id);
    expect(run).toMatchObject({
      case_id: kase.id,
      user_id: user.id,
      version: 1,
      title: 'LedgerLens',
      plan: 'free',
      engine: 'rules',
      engine_label: 'Rules engine · deterministic, keyless',
      status: 'queued',
      step_index: 0,
      progress: 0,
      current_step: 'intake',
      attempts: 0,
      share_enabled: false,
      share_token: null,
      lease_until: null,
    });
    expect(run.steps.map((s) => s.key)).toEqual([
      'intake',
      'research_communities',
      'research_web',
      'research_builders',
      'mine_evidence',
      'score_dimensions',
      'debate_opening',
      'debate_rebuttal_1',
      'citation_guard',
      'judge',
      'finalize',
    ]);
    expect(run.budget).toMatchObject({ queries: 8, maxEvidence: 30, debateRounds: 1, maxLlmCalls: 34 });
    expect(run.case_snapshot.title).toBe('LedgerLens');
    expect(run.case_snapshot.links).toEqual([]);

    // One audit credit is charged up front.
    const usage = await query<{ kind: string; quantity: string; metadata: { plan: string } }>(
      `select kind, quantity, metadata from usage_events where run_id = $1`,
      [run.id],
    );
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ kind: 'audit_started', metadata: { plan: 'free' } });
    expect(Number(usage[0]!.quantity)).toBe(1);

    const snapshot = await getQuotaSnapshot(user.id);
    expect(snapshot).toMatchObject({ plan: 'free', auditsUsed: 1, auditsLimit: 3, auditsRemaining: 2, canRunAudit: true, activeCases: 1 });

    // The case now points at its latest run.
    const caseRow = await queryOne<{ latest_run_id: string; status: string }>(`select latest_run_id, status from cases where id = $1`, [
      kase.id,
    ]);
    expect(caseRow).toEqual({ latest_run_id: run.id, status: 'running' });
    expect(
      await queryOne<{ name: string }>(`select name from product_events where user_id = $1 and name = 'audit_created'`, [user.id]),
    ).toBeTruthy();

    // A second hearing on the same case is refused while the first is active, without charging.
    const busy = await expectRunError(createAuditRun(user.id, kase.id), 'CASE_BUSY', { run_id: run.id });
    expect(busy.message).toContain('already in progress');
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(1);
    const count = await queryOne<{ n: number }>(`select count(*)::int as n from audit_runs where case_id = $1`, [kase.id]);
    expect(count?.n).toBe(1);
  });

  it('cancels an active run, refunds exactly one credit, restores the case, and allows a new version', async () => {
    const user = await createTestUser();
    const other = await createTestUser();
    const kase = await createCase(user.id, sampleCaseInput());
    const run = await createAuditRun(user.id, kase.id);

    // Non-owners cannot cancel.
    expect(await cancelRun(run.id, other.id)).toBeNull();
    expect((await getRunRecord(run.id))?.status).toBe('queued');
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(1);

    const cancelled = await cancelRun(run.id, user.id);
    expect(cancelled).toMatchObject({ id: run.id, status: 'cancelled', error: 'cancelled_by_user' });
    expect(cancelled?.completed_at).not.toBeNull();

    const snapshot = await getQuotaSnapshot(user.id);
    expect(snapshot).toMatchObject({ auditsUsed: 0, auditsRemaining: 3, canRunAudit: true });
    const events = await query<{ kind: string }>(`select kind from usage_events where run_id = $1 order by id`, [run.id]);
    expect(events.map((e) => e.kind)).toEqual(['audit_started', 'audit_refund']);
    const caseRow = await queryOne<{ status: string; latest_run_id: string }>(`select status, latest_run_id from cases where id = $1`, [kase.id]);
    expect(caseRow).toEqual({ status: 'draft', latest_run_id: run.id });
    expect(
      await queryOne(`select 1 from product_events where user_id = $1 and name = 'audit_cancelled'`, [user.id]),
    ).toBeTruthy();

    // Cancelling twice is a no-op and never double-refunds.
    expect(await cancelRun(run.id, user.id)).toBeNull();
    expect(await refundAuditQuota(run.id, user.id, 'again')).toBe(false);
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(0);
    expect(await query(`select 1 from usage_events where run_id = $1 and kind = 'audit_refund'`, [run.id])).toHaveLength(1);

    // A new version can now be opened on the same case.
    const second = await createAuditRun(user.id, kase.id);
    expect(second.id).not.toBe(run.id);
    expect(second.version).toBe(2);
    expect(second.status).toBe('queued');
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(1);

    // Advancing one step executes only intake (no network) and persists state.
    const advanced = await advanceRun(second.id, { maxSteps: 1 });
    expect(advanced).toMatchObject({
      status: 'running',
      step_index: 1,
      progress: 9,
      current_step: 'research_communities',
      attempts: 0,
      error: null,
    });
    expect(advanced?.started_at).not.toBeNull();
    const state = await queryOne<{ state: { intake?: { riskiest_assumption: string }; queries?: unknown; source_status?: unknown[]; debate?: unknown } }>(
      `select state from audit_runs where id = $1`,
      [second.id],
    );
    expect(state?.state.intake?.riskiest_assumption.length).toBeGreaterThan(0);
    expect(state?.state.queries).toBeTruthy();
    expect(state?.state.source_status).toEqual([]);
    expect(state?.state.debate).toBeTruthy();
    // The stored state is resumable JSON and the run no longer holds a lease.
    const lease = await queryOne<{ lease_until: Date | null; heartbeat_at: Date | null }>(
      `select lease_until, heartbeat_at from audit_runs where id = $1`,
      [second.id],
    );
    expect(lease?.lease_until).toBeNull();
    expect(lease?.heartbeat_at).not.toBeNull();

    // A live lease blocks other workers from claiming the run.
    await execute(`update audit_runs set lease_until = now() + interval '60 seconds' where id = $1`, [second.id]);
    const blocked = await advanceRun(second.id, { maxSteps: 1 });
    expect(blocked?.step_index).toBe(1);
    expect(blocked?.status).toBe('running');

    // After cancelling the second run the credit is refunded again.
    await execute(`update audit_runs set lease_until = null where id = $1`, [second.id]);
    await cancelRun(second.id, user.id);
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(0);
    expect(await advanceRun('00000000-0000-0000-0000-000000000000', { maxSteps: 1 })).toBeNull();
  });

  it('enforces the monthly quota (402) and lifts it on Pro/Ultra with the right run budgets', async () => {
    const user = await createTestUser();
    const kase = await createCase(user.id, sampleCaseInput());
    await charge(user.id, 3);

    let snapshot = await getQuotaSnapshot(user.id);
    expect(snapshot).toMatchObject({ plan: 'free', auditsUsed: 3, auditsRemaining: 0, canRunAudit: false });

    const err = await expectRunError(createAuditRun(user.id, kase.id), 'QUOTA_EXCEEDED', { plan: 'free', used: 3, limit: 3 });
    expect(err.message).toContain('used all audits');
    expect(typeof err.details.period_end).toBe('string');
    expect(await query(`select 1 from audit_runs where case_id = $1`, [kase.id])).toHaveLength(0);
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(3);

    // A usage event from outside the billing period is ignored once a billing period exists.
    await setSubscription(user.id, 'pro');
    await execute(
      `insert into usage_events (user_id, kind, quantity, metadata, created_at) values ($1, 'audit_started', 1, '{"plan":"pro"}'::jsonb, now() - interval '40 days')`,
      [user.id],
    );
    snapshot = await getQuotaSnapshot(user.id);
    expect(snapshot).toMatchObject({ plan: 'pro', auditsUsed: 3, auditsLimit: 25, auditsRemaining: 22, periodSource: 'billing', canRunAudit: true });

    const proRun = await createAuditRun(user.id, kase.id);
    expect(proRun.plan).toBe('pro');
    expect(proRun.steps).toHaveLength(12);
    expect(proRun.steps.map((s) => s.key)).toContain('debate_rebuttal_2');
    expect(proRun.steps.map((s) => s.key)).not.toContain('debate_rebuttal_3');
    expect(proRun.budget).toMatchObject({ queries: 20, maxEvidence: 70, debateRounds: 2, maxLlmCalls: 60 });
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(4);
    await cancelRun(proRun.id, user.id);

    // Fill the Pro quota (25): 3 prior + 22 = 25.
    await charge(user.id, 22);
    snapshot = await getQuotaSnapshot(user.id);
    expect(snapshot).toMatchObject({ plan: 'pro', auditsUsed: 25, auditsRemaining: 0, canRunAudit: false });
    await expectRunError(createAuditRun(user.id, kase.id), 'QUOTA_EXCEEDED', { plan: 'pro', used: 25, limit: 25 });

    // Upgrading to Ultra lifts the limit and snapshots Ultra's budget.
    await setSubscription(user.id, 'ultra');
    const ultraRun = await createAuditRun(user.id, kase.id);
    expect(ultraRun.plan).toBe('ultra');
    expect(ultraRun.steps).toHaveLength(13);
    expect(ultraRun.steps.map((s) => s.key)).toContain('debate_rebuttal_3');
    expect(ultraRun.budget).toMatchObject({ queries: 40, maxEvidence: 130, debateRounds: 3, maxLlmCalls: 95 });
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(26);
    await cancelRun(ultraRun.id, user.id);
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(25);
  });

  it('treats a cancelled subscription as paid only until the end of its period, and paused as free', async () => {
    const user = await createTestUser();

    await setSubscription(user.id, 'pro', { status: 'canceled', periodEnd: new Date(Date.now() + 7 * 24 * 3600 * 1000) });
    expect((await getQuotaSnapshot(user.id)).plan).toBe('pro');

    await setSubscription(user.id, 'pro', { status: 'canceled', periodEnd: new Date(Date.now() - 24 * 3600 * 1000) });
    expect((await getQuotaSnapshot(user.id)).plan).toBe('free');

    await setSubscription(user.id, 'ultra', { status: 'paused' });
    expect((await getQuotaSnapshot(user.id)).plan).toBe('free');

    await setSubscription(user.id, 'ultra', { status: 'past_due' });
    expect((await getQuotaSnapshot(user.id)).plan).toBe('ultra');

    await setSubscription(user.id, 'pro', { status: 'trialing' });
    expect((await getQuotaSnapshot(user.id)).plan).toBe('pro');

    // A 'canceled' subscription with no period end falls back to Free.
    await setSubscription(user.id, 'pro', { status: 'canceled', periodStart: null, periodEnd: null });
    expect((await getQuotaSnapshot(user.id)).plan).toBe('free');
  });

  it('rejects malformed, unknown, foreign and archived cases with NOT_FOUND', async () => {
    const owner = await createTestUser();
    const other = await createTestUser();
    const kase = await createCase(owner.id, sampleCaseInput());
    const archivedCase = await insertCase({ userId: owner.id, archived: true });

    await expectRunError(createAuditRun(owner.id, 'not-a-uuid'), 'NOT_FOUND');
    await expectRunError(createAuditRun(owner.id, '00000000-0000-0000-0000-000000000000'), 'NOT_FOUND');
    await expectRunError(createAuditRun(other.id, kase.id), 'NOT_FOUND');
    await expectRunError(createAuditRun(owner.id, archivedCase), 'NOT_FOUND');
  });
});

describe('run route handlers (start, tick, cancel)', () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;
  let other: Awaited<ReturnType<typeof createTestUser>>;
  let kaseId = '';

  beforeAll(async () => {
    await resetDb();
    user = await createTestUser();
    other = await createTestUser();
    kaseId = (await createCase(user.id, sampleCaseInput({ title: 'Route Run Case' }))).id;
  });

  afterAll(async () => {
    authAs(null);
    await closeDb();
  });

  it('POST /api/cases/[id]/audits starts a hearing, returns 409 CASE_BUSY for a concurrent one, and the cancel route refunds it', async () => {
    authAs(null);
    const anon = await startAuditRoute(jsonRequest(`/api/cases/${kaseId}/audits`, 'POST'), params({ id: kaseId }));
    expect(anon.status).toBe(401);
    expect((await readJson<ErrorLike>(anon)).error.code).toBe('UNAUTHENTICATED');

    authAs(user.token);
    const started = await startAuditRoute(jsonRequest(`/api/cases/${kaseId}/audits`, 'POST'), params({ id: kaseId }));
    expect(started.status).toBe(201);
    const { run } = await readJson<{ run: { id: string; plan: string; status: string; step_index: number } }>(started);
    expect(run.plan).toBe('free');
    expect(['queued', 'running']).toContain(run.status);
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(1);

    // The route schedules the first step in the background; wait for it to finish.
    let current = await getRunRecord(run.id);
    for (let i = 0; i < 80 && current && current.step_index < 1 && current.status !== 'failed'; i++) {
      await sleep(25);
      current = await getRunRecord(run.id);
    }
    expect(current?.step_index).toBe(1);
    expect(current?.status).toBe('running');

    const busy = await startAuditRoute(jsonRequest(`/api/cases/${kaseId}/audits`, 'POST'), params({ id: kaseId }));
    expect(busy.status).toBe(409);
    const busyBody = await readJson<ErrorLike>(busy);
    expect(busyBody.error.code).toBe('CASE_BUSY');
    expect(busyBody.error.details).toMatchObject({ run_id: run.id });
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(1);

    // Another user can neither start nor cancel on this case/run.
    authAs(other.token);
    const foreignStart = await startAuditRoute(jsonRequest(`/api/cases/${kaseId}/audits`, 'POST'), params({ id: kaseId }));
    expect(foreignStart.status).toBe(404);
    const foreignCancel = await cancelRoute(jsonRequest(`/api/runs/${run.id}/cancel`, 'POST'), params({ id: run.id }));
    expect(foreignCancel.status).toBe(404);

    authAs(user.token);
    const cancelled = await cancelRoute(jsonRequest(`/api/runs/${run.id}/cancel`, 'POST'), params({ id: run.id }));
    expect(cancelled.status).toBe(200);
    const cancelledBody = await readJson<{
      run: { id: string; status: string; error: string };
      report: null;
      evidence: unknown[];
      entitlements: { plan: string; exports: boolean; share: boolean; share_url: string | null };
    }>(cancelled);
    expect(cancelledBody.run).toMatchObject({ id: run.id, status: 'cancelled', error: 'cancelled_by_user' });
    expect(cancelledBody.report).toBeNull();
    expect(cancelledBody.entitlements).toEqual({ plan: 'free', exports: false, share: false, share_url: null });
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(0);

    const again = await cancelRoute(jsonRequest(`/api/runs/${run.id}/cancel`, 'POST'), params({ id: run.id }));
    expect(again.status).toBe(409);
    expect((await readJson<ErrorLike>(again)).error.code).toBe('NOT_CANCELLABLE');

    const unknown = await cancelRoute(jsonRequest('/api/runs/00000000-0000-0000-0000-000000000000/cancel', 'POST'), {
      params: Promise.resolve({ id: '00000000-0000-0000-0000-000000000000' }),
    });
    expect(unknown.status).toBe(404);
  });

  it('POST /api/runs/[id]/tick advances a queued run by exactly one step and returns the run payload', async () => {
    const kase = await createCase(user.id, sampleCaseInput({ title: 'Tick Case' }));
    const { runId } = await insertRun({ userId: user.id, caseId: kase.id, status: 'queued', evidence: false });

    // Cross-origin ticks are rejected before touching the run.
    const badOrigin = await tickRoute(
      jsonRequest(`/api/runs/${runId}/tick`, 'POST', undefined, { origin: 'https://evil.example' }),
      params({ id: runId }),
    );
    expect(badOrigin.status).toBe(403);
    expect((await readJson<ErrorLike>(badOrigin)).error.code).toBe('BAD_ORIGIN');

    authAs(user.token);
    const res = await tickRoute(jsonRequest(`/api/runs/${runId}/tick`, 'POST'), params({ id: runId }));
    expect(res.status).toBe(200);
    const body = await readJson<{
      run: { id: string; status: string; step_index: number; progress: number; current_step: string };
      report: null;
      evidence: unknown[];
      entitlements: { plan: string; exports: boolean; share: boolean; share_url: string | null };
    }>(res);
    expect(body.run).toMatchObject({ id: runId, status: 'running', step_index: 1, progress: 9, current_step: 'research_communities' });
    expect(body.report).toBeNull();
    expect(body.evidence).toEqual([]);
    expect(body.entitlements).toEqual({ plan: 'free', exports: false, share: false, share_url: null });

    // Other users and unknown ids get 404.
    authAs(other.token);
    const foreign = await tickRoute(jsonRequest(`/api/runs/${runId}/tick`, 'POST'), params({ id: runId }));
    expect(foreign.status).toBe(404);
    authAs(user.token);
    const unknown = await tickRoute(jsonRequest('/api/runs/00000000-0000-0000-0000-000000000000/tick', 'POST'), {
      params: Promise.resolve({ id: '00000000-0000-0000-0000-000000000000' }),
    });
    expect(unknown.status).toBe(404);

    // Cancelling makes further ticks a cheap no-op (no more steps run).
    await cancelRun(runId, user.id);
    const afterCancel = await tickRoute(jsonRequest(`/api/runs/${runId}/tick`, 'POST'), params({ id: runId }));
    expect(afterCancel.status).toBe(200);
    const afterBody = await readJson<{ run: { status: string; step_index: number } }>(afterCancel);
    expect(afterBody.run).toMatchObject({ status: 'cancelled', step_index: 1 });
  });

  it('maps exhausted quota on the start route to 402 QUOTA_EXCEEDED and hides foreign cases behind 404', async () => {
    const fresh = await createTestUser();
    const freshCase = await createCase(fresh.id, sampleCaseInput());
    await charge(fresh.id, 3);

    authAs(fresh.token);
    const res = await startAuditRoute(jsonRequest(`/api/cases/${freshCase.id}/audits`, 'POST'), params({ id: freshCase.id }));
    expect(res.status).toBe(402);
    const body = await readJson<ErrorLike>(res);
    expect(body.error.code).toBe('QUOTA_EXCEEDED');
    expect(body.error.details).toMatchObject({ plan: 'free', used: 3, limit: 3 });
    expect(await query(`select 1 from audit_runs where case_id = $1`, [freshCase.id])).toHaveLength(0);

    authAs(user.token);
    const foreign = await startAuditRoute(jsonRequest(`/api/cases/${freshCase.id}/audits`, 'POST'), params({ id: freshCase.id }));
    expect(foreign.status).toBe(404);
    expect((await readJson<ErrorLike>(foreign)).error.code).toBe('NOT_FOUND');
  });
});
