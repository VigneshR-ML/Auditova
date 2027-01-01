import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { closeDb, execute, query, queryOne } from '@/lib/db';
import { GET as cronGet, POST as cronPost } from '@/app/api/cron/sweep/route';
import {
  createTestUser,
  insertCase,
  insertRun,
  readJson,
  resetDb,
  type ErrorLike,
} from './helpers';

const ORIGINAL_CRON_SECRET = process.env.CRON_SECRET;
const SECRET = 'integration-cron-secret';

function cronRequest(method: 'GET' | 'POST', headers: Record<string, string> = {}): Request {
  return new Request('http://localhost:3000/api/cron/sweep', { method, headers });
}

afterAll(() => {
  if (ORIGINAL_CRON_SECRET === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = ORIGINAL_CRON_SECRET;
});

describe('cron sweep endpoint — authentication', () => {
  beforeAll(async () => {
    await resetDb();
    process.env.CRON_SECRET = SECRET;
  });

  afterAll(async () => {
    await closeDb();
  });

  it('returns 503 CRON_NOT_CONFIGURED when CRON_SECRET is unset or blank', async () => {
    delete process.env.CRON_SECRET;
    try {
      const cases: Record<string, string>[] = [{}, { authorization: `Bearer ${SECRET}` }];
      for (const headers of cases) {
        const res = await cronGet(cronRequest('GET', headers));
        expect(res.status).toBe(503);
        const body = await readJson<ErrorLike>(res);
        expect(body.error.code).toBe('CRON_NOT_CONFIGURED');
        expect(body.error.message).toContain('CRON_SECRET');
      }
      process.env.CRON_SECRET = '   ';
      const blank = await cronGet(cronRequest('GET', { authorization: 'Bearer    ' }));
      expect(blank.status).toBe(503);
    } finally {
      process.env.CRON_SECRET = SECRET;
    }
  });

  it('returns 401 for missing, malformed, or wrong credentials', async () => {
    const cases: Record<string, string>[] = [
      {},
      { authorization: `Bearer ${SECRET}-wrong` },
      { authorization: SECRET }, // missing "Bearer " prefix
      { 'x-cron-secret': 'nope' },
      { 'x-cron-secret': `${SECRET}extra` },
      { authorization: 'Bearer wrong', 'x-cron-secret': 'also-wrong' },
    ];
    for (const headers of cases) {
      const res = await cronGet(cronRequest('GET', headers));
      expect(res.status).toBe(401);
      expect((await readJson<ErrorLike>(res)).error.code).toBe('UNAUTHORIZED');
    }
    const wrongPost = await cronPost(cronRequest('POST', { authorization: 'Bearer wrong' }));
    expect(wrongPost.status).toBe(401);
  });

  it('accepts Authorization: Bearer <CRON_SECRET> and x-cron-secret on GET and POST', async () => {
    for (const [method, headers] of [
      ['GET', { authorization: `Bearer ${SECRET}` }],
      ['GET', { authorization: `bearer ${SECRET}` }], // scheme is case-insensitive
      ['GET', { 'x-cron-secret': SECRET }],
      ['POST', { authorization: `Bearer ${SECRET}` }],
    ] as const) {
      const res = method === 'GET' ? await cronGet(cronRequest(method, headers)) : await cronPost(cronRequest(method, headers));
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await readJson(res)).toEqual({ ok: true, recovered: 0, run_ids: [], zombies: 0 });
    }
  });
});

describe('sweepStaleRuns behaviour via the cron endpoint', () => {
  let zombieUser: Awaited<ReturnType<typeof createTestUser>>;
  let staleUser: Awaited<ReturnType<typeof createTestUser>>;
  let liveUser: Awaited<ReturnType<typeof createTestUser>>;
  let zombieCase: string;
  let staleCase: string;
  let liveCase: string;
  let zombieRun: string;
  let staleRun: string;
  let liveRun: string;

  async function charge(userId: string, runId: string | null = null): Promise<void> {
    await execute(
      `insert into usage_events (user_id, run_id, kind, quantity, metadata) values ($1, $2, 'audit_started', 1, '{"plan":"free"}'::jsonb)`,
      [userId, runId],
    );
  }

  async function usedAudits(userId: string): Promise<number> {
    const row = await queryOne<{ used: string | number }>(
      `select coalesce(sum(case when kind = 'audit_started' then quantity else -quantity end), 0) as used
         from usage_events where user_id = $1`,
      [userId],
    );
    return Number(row?.used ?? 0);
  }

  beforeAll(async () => {
    await resetDb();
    process.env.CRON_SECRET = SECRET;

    zombieUser = await createTestUser();
    staleUser = await createTestUser();
    liveUser = await createTestUser();

    // 1. Zombie: running for 3 hours with no lease and no heartbeat.
    zombieCase = await insertCase({ userId: zombieUser.id, input: { title: 'Zombie Case' } });
    const zombie = await insertRun({
      userId: zombieUser.id,
      caseId: zombieCase,
      status: 'running',
      stepIndex: 2,
      createdAt: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
      leaseUntil: null,
    });
    zombieRun = zombie.runId;
    await charge(zombieUser.id, zombieRun);
    await execute(`update audit_runs set heartbeat_at = now() - interval '3 hours' where id = $1`, [zombieRun]);

    // 2. Fresh stale run: queued under 2h ago with no lease; a single offline
    //    `intake` step is enough to observe that the sweep resumed it.
    staleCase = await insertCase({ userId: staleUser.id, input: { title: 'Stale Case' } });
    const stale = await insertRun({
      userId: staleUser.id,
      caseId: staleCase,
      status: 'queued',
      steps: [{ key: 'intake', label: 'Intake', short: 'Intake' }],
      createdAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      leaseUntil: null,
    });
    staleRun = stale.runId;
    await charge(staleUser.id, staleRun);

    // 3. Live run: someone holds the lease right now — must be left alone.
    liveCase = await insertCase({ userId: liveUser.id, input: { title: 'Live Case' } });
    const live = await insertRun({
      userId: liveUser.id,
      caseId: liveCase,
      status: 'running',
      stepIndex: 1,
      createdAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
      leaseUntil: new Date(Date.now() + 60 * 1000).toISOString(),
    });
    liveRun = live.runId;
    await charge(liveUser.id, liveRun);

    // Housekeeping fixtures: one expired session (>7 days) and old rate-limit rows.
    await execute(
      `insert into sessions (user_id, token_hash, expires_at) values ($1, 'expired-session-hash', now() - interval '10 days')`,
      [zombieUser.id],
    );
    await execute(
      `insert into rate_limits (key, window_start, count) values ('cron-old-limit', now() - interval '3 days', 5), ('cron-fresh-limit', now(), 1)`,
    );
  });

  afterAll(async () => {
    await closeDb();
  });

  it('times out zombies, refunds them, resumes fresh stale runs and ignores live leases', async () => {
    const res = await cronPost(cronRequest('POST', { authorization: `Bearer ${SECRET}` }));
    expect(res.status).toBe(200);
    const body = await readJson<{ ok: boolean; recovered: number; run_ids: string[]; zombies: number }>(res);
    expect(body).toEqual({ ok: true, recovered: 1, run_ids: [staleRun], zombies: 1 });

    // ── Zombie ────────────────────────────────────────────────────────────
    const zombieRow = await queryOne<{
      status: string;
      error: string;
      lease_until: Date | null;
      heartbeat_at: Date;
      step_index: number;
    }>(`select status, error, lease_until, heartbeat_at, step_index from audit_runs where id = $1`, [zombieRun]);
    expect(zombieRow).toMatchObject({ status: 'failed', error: 'Hearing timed out', lease_until: null, step_index: 2 });
    expect(zombieRow?.heartbeat_at).toBeInstanceOf(Date);
    // Timed-out runs get their audit credit back, exactly once.
    expect(await usedAudits(zombieUser.id)).toBe(0);
    const zombieRefunds = await query<{ metadata: { reason?: string }; kind: string }>(
      `select kind, metadata from usage_events where run_id = $1 and kind = 'audit_refund'`,
      [zombieRun],
    );
    expect(zombieRefunds).toHaveLength(1);
    expect(zombieRefunds[0]!.metadata).toMatchObject({ reason: 'run_timeout' });
    const timedOut = await queryOne<{ props: { run_id: string } }>(
      `select props from product_events where user_id = $1 and name = 'audit_timed_out'`,
      [zombieUser.id],
    );
    expect(timedOut?.props).toMatchObject({ run_id: zombieRun });
    // The case has no sealed report so it is marked failed.
    expect((await queryOne<{ status: string }>(`select status from cases where id = $1`, [zombieCase]))?.status).toBe('failed');

    // ── Stale run: resumed by the sweep ───────────────────────────────────
    const staleRow = await queryOne<{ status: string; step_index: number; error: string | null }>(
      `select status, step_index, error from audit_runs where id = $1`,
      [staleRun],
    );
    // The sweep advanced the run: the intake step ran and persisted before the
    // fixture's missing follow-up steps caused the runner to fail it loudly.
    expect(staleRow?.step_index).toBe(1);
    expect(staleRow?.status).toBe('failed');
    expect(staleRow?.error).toContain('no remaining steps');
    // Failed runs are refunded too (no double charge left behind).
    expect(await usedAudits(staleUser.id)).toBe(0);
    expect(
      await queryOne(`select 1 from usage_events where run_id = $1 and kind = 'audit_refund'`, [staleRun]),
    ).toBeTruthy();
    expect(
      await queryOne<{ metadata: { reason?: string } }>(
        `select metadata from usage_events where run_id = $1 and kind = 'audit_refund'`,
        [staleRun],
      ),
    ).toMatchObject({ metadata: { reason: 'run_inconsistent' } });
    const state = await queryOne<{ state: { intake?: { riskiest_assumption?: string } } }>(
      `select state from audit_runs where id = $1`,
      [staleRun],
    );
    expect(state?.state.intake?.riskiest_assumption?.length).toBeGreaterThan(0);

    // ── Live-lease run: untouched ─────────────────────────────────────────
    const liveRow = await queryOne<{ status: string; step_index: number; lease_until: Date | null }>(
      `select status, step_index, lease_until from audit_runs where id = $1`,
      [liveRun],
    );
    expect(liveRow?.status).toBe('running');
    expect(liveRow?.step_index).toBe(1);
    expect(liveRow?.lease_until?.getTime()).toBeGreaterThan(Date.now());
    expect(await usedAudits(liveUser.id)).toBe(1);
    expect(await query(`select 1 from usage_events where run_id = $1 and kind = 'audit_refund'`, [liveRun])).toHaveLength(0);

    // ── Housekeeping ──────────────────────────────────────────────────────
    expect(await queryOne(`select 1 from sessions where token_hash = 'expired-session-hash'`)).toBeNull();
    // Active sessions are preserved.
    expect(await queryOne(`select 1 from sessions where user_id = $1`, [zombieUser.id])).toBeTruthy();
    expect(await queryOne(`select 1 from rate_limits where key = 'cron-old-limit'`)).toBeNull();
    expect(await queryOne(`select 1 from rate_limits where key = 'cron-fresh-limit'`)).toBeTruthy();
  });

  it('is idempotent: a second sweep finds nothing left to recover or time out', async () => {
    const res = await cronGet(cronRequest('GET', { 'x-cron-secret': SECRET }));
    expect(res.status).toBe(200);
    expect(await readJson(res)).toEqual({ ok: true, recovered: 0, run_ids: [], zombies: 0 });
    // No second refund was written for the zombie.
    expect(await query(`select 1 from usage_events where run_id = $1 and kind = 'audit_refund'`, [zombieRun])).toHaveLength(1);
    expect(await usedAudits(zombieUser.id)).toBe(0);
  });

  it('does not treat a recently created run with an active lease as a zombie even when it is old', async () => {
    const user = await createTestUser();
    const kase = await insertCase({ userId: user.id, input: { title: 'Leased Old Case' } });
    const { runId } = await insertRun({
      userId: user.id,
      caseId: kase,
      status: 'running',
      stepIndex: 1,
      createdAt: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
      leaseUntil: new Date(Date.now() + 60 * 1000).toISOString(),
    });
    const res = await cronGet(cronRequest('GET', { authorization: `Bearer ${SECRET}` }));
    expect(await readJson(res)).toEqual({ ok: true, recovered: 0, run_ids: [], zombies: 0 });
    const row = await queryOne<{ status: string; error: string | null }>(`select status, error from audit_runs where id = $1`, [runId]);
    expect(row).toEqual({ status: 'running', error: null });
  });

  it('picks up a run whose lease expired and fails it after max attempts, refunding the credit', async () => {
    const user = await createTestUser();
    const kase = await insertCase({ userId: user.id, input: { title: 'Expired Lease Case' } });
    // A run stuck on an unknown step key: each sweep attempt fails the step and
    // increments `attempts`; after 3 attempts the runner marks it failed.
    const { runId } = await insertRun({
      userId: user.id,
      caseId: kase,
      status: 'running',
      steps: [{ key: 'not_a_real_step', label: 'Broken Step' }],
      stepIndex: 0,
      createdAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
      leaseUntil: new Date(Date.now() - 60 * 1000).toISOString(),
    });
    await charge(user.id, runId);

    // Sweep #1: fails the step once, lease cleared, attempts = 1 (still running).
    let res = await cronGet(cronRequest('GET', { authorization: `Bearer ${SECRET}` }));
    expect(await readJson(res)).toEqual({ ok: true, recovered: 1, run_ids: [runId], zombies: 0 });
    let row = await queryOne<{ status: string; attempts: number; error: string }>(
      `select status, attempts, error from audit_runs where id = $1`,
      [runId],
    );
    expect(row?.status).toBe('running');
    expect(row?.attempts).toBe(1);
    expect(row?.error).toContain('Unknown pipeline step');
    expect(await usedAudits(user.id)).toBe(1);

    // Sweep #2: attempts = 2.
    res = await cronGet(cronRequest('GET', { authorization: `Bearer ${SECRET}` }));
    expect((await readJson<{ recovered: number }>(res)).recovered).toBe(1);
    row = await queryOne(`select status, attempts, error from audit_runs where id = $1`, [runId]);
    expect(row).toMatchObject({ status: 'running', attempts: 2 });

    // Sweep #3: third strike → failed + refunded.
    res = await cronGet(cronRequest('GET', { authorization: `Bearer ${SECRET}` }));
    expect((await readJson<{ recovered: number }>(res)).recovered).toBe(1);
    row = await queryOne(`select status, attempts, error from audit_runs where id = $1`, [runId]);
    expect(row).toMatchObject({ status: 'failed', attempts: 3 });
    expect(row?.error).toContain('Unknown pipeline step');
    expect(await usedAudits(user.id)).toBe(0);
    expect(
      await queryOne<{ metadata: { reason?: string } }>(
        `select metadata from usage_events where run_id = $1 and kind = 'audit_refund'`,
        [runId],
      ),
    ).toMatchObject({ metadata: { reason: 'run_failed' } });
    expect((await queryOne<{ status: string }>(`select status from cases where id = $1`, [kase]))?.status).toBe('failed');
    expect(
      await queryOne<{ props: { run_id: string; step: string } }>(
        `select props from product_events where user_id = $1 and name = 'audit_failed'`,
        [user.id],
      ),
    ).toMatchObject({ props: { run_id: runId, step: 'not_a_real_step' } });

    // A fourth sweep no longer sees it.
    res = await cronGet(cronRequest('GET', { authorization: `Bearer ${SECRET}` }));
    expect(await readJson(res)).toEqual({ ok: true, recovered: 0, run_ids: [], zombies: 0 });
  });
});
