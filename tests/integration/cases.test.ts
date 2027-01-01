import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

vi.mock('next/headers', async () => {
  const { cookieJar } = await import('./helpers');
  return {
    cookies: async () => ({
      get: (name: string) => (name === 'auditova_session' && cookieJar.token ? { name, value: cookieJar.token } : undefined),
    }),
  };
});

import { closeDb, query, queryOne } from '@/lib/db';
import { createCase, updateCase, setCaseArchived } from '@/lib/case-service';
import { getCaseForUser } from '@/lib/repo';
import { RunError } from '@/lib/pipeline/runner';
import { caseFieldsSchema, patchCaseSchema } from '@/lib/schemas';
import { getQuotaSnapshot } from '@/lib/usage';
import { GET as listCasesRoute, POST as createCaseRoute } from '@/app/api/cases/route';
import { GET as getCaseRoute, PATCH as patchCaseRoute, DELETE as deleteCaseRoute } from '@/app/api/cases/[id]/route';
import {
  authAs,
  createTestUser,
  getRequest,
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
import { makeReport } from '../unit/fixtures';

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

const links = (n: number): string[] => Array.from({ length: n }, (_, i) => `https://example.com/link-${i + 1}`);
const notes = (n: number): string => 'n'.repeat(n);

describe('case service — active case limits, archive lifecycle and isolation', () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;
  let other: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    await resetDb();
    user = await createTestUser();
    other = await createTestUser();
  });

  afterAll(async () => {
    await closeDb();
  });

  it('allows Free users two active cases and rejects a third with CASE_LIMIT', async () => {
    const first = await createCase(user.id, sampleCaseInput({ title: 'First Case' }));
    expect(first.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.user_id).toBe(user.id);
    expect(first.status).toBe('draft');
    expect(first.latest_run_id).toBeNull();
    expect(first.archived_at).toBeNull();

    const second = await createCase(user.id, sampleCaseInput({ title: 'Second Case' }));
    const err = await expectRunError(createCase(user.id, sampleCaseInput({ title: 'Third Case' })), 'CASE_LIMIT', {
      plan: 'free',
      active_cases: 2,
      max_active_cases: 2,
    });
    expect(err.message).toContain('Free plan allows 2 active cases');
    expect(err.message).toContain('Archive a case or upgrade');

    const snapshot = await getQuotaSnapshot(user.id);
    expect(snapshot).toMatchObject({ plan: 'free', activeCases: 2, maxActiveCases: 2, canCreateCase: false });
    expect(snapshot.auditsUsed).toBe(0);
    expect(snapshot.canRunAudit).toBe(true);

    // Exactly two cases exist for the user (the failed create did not insert).
    const rows = await query(`select id from cases where user_id = $1`, [user.id]);
    expect(rows).toHaveLength(2);

    // Keep ids for the next test.
    firstId = first.id;
    secondId = second.id;
  });

  let firstId = '';
  let secondId = '';

  it('archiving frees a slot; unarchiving is blocked while at the active limit', async () => {
    const archived = await setCaseArchived(user.id, firstId, true);
    expect(archived?.archived_at).not.toBeNull();

    const third = await createCase(user.id, sampleCaseInput({ title: 'Replacement Case' }));
    expect(third.title).toBe('Replacement Case');

    // Back at 2 active cases: unarchiving the first must fail.
    const err = await expectRunError(setCaseArchived(user.id, firstId, false), 'CASE_LIMIT', {
      plan: 'free',
      active_cases: 2,
      max_active_cases: 2,
    });
    expect(err.message).toContain('active cases');

    // Archive one more → unarchive succeeds.
    await setCaseArchived(user.id, secondId, true);
    const restored = await setCaseArchived(user.id, firstId, false);
    expect(restored?.archived_at).toBeNull();

    const snapshot = await getQuotaSnapshot(user.id);
    expect(snapshot.activeCases).toBe(2);

    // Restore to a clean slate for subsequent tests: archive everything.
    await setCaseArchived(user.id, firstId, true);
    expect((await getQuotaSnapshot(user.id)).activeCases).toBe(1);
  });

  it('updating an archived case returns null and archived cases stay hidden from getCaseForUser', async () => {
    expect(await updateCase(user.id, firstId, { title: 'Nope' })).toBeNull();
    expect(await getCaseForUser(firstId, user.id)).toBeNull();
    expect((await getCaseForUser(firstId, user.id, true))?.title).toBe('First Case');
    expect(await updateCase(other.id, firstId, { title: 'Stolen' })).toBeNull();
    expect(await setCaseArchived(other.id, firstId, true)).toBeNull();
    expect(await getCaseForUser(firstId, other.id)).toBeNull();
  });

  it('updateCase applies partial patches and rejects malformed ids', async () => {
    const fresh = await createCase(user.id, sampleCaseInput({ title: 'Patch Me' }));
    const updated = await updateCase(user.id, fresh.id, {
      title: 'Patched Title',
      price_point: '$99/month',
      links: ['https://example.com/a', 'https://example.com/b'],
      notes: 'Private note',
    });
    expect(updated).toMatchObject({
      id: fresh.id,
      title: 'Patched Title',
      price_point: '$99/month',
      links: ['https://example.com/a', 'https://example.com/b'],
      notes: 'Private note',
      one_liner: fresh.one_liner,
    });

    expect(await updateCase(user.id, 'not-a-uuid', { title: 'X' })).toBeNull();
    expect(await updateCase(user.id, '00000000-0000-0000-0000-000000000000', { title: 'X' })).toBeNull();
    expect(await updateCase(user.id, fresh.id, {})).toBeNull();
    await setCaseArchived(user.id, fresh.id, true);
  });

  it('archiving a case with an in-flight hearing cancels the run and refunds the credit', async () => {
    const kase = await createCase(user.id, sampleCaseInput({ title: 'Busy Case' }));
    const { runId } = await insertRun({ userId: user.id, caseId: kase.id, status: 'running', stepIndex: 1 });
    // Simulate the charge that createAuditRun makes.
    await query(
      `insert into usage_events (user_id, run_id, kind, quantity, metadata) values ($1, $2, 'audit_started', 1, '{"plan":"free"}'::jsonb)`,
      [user.id, runId],
    );
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(1);

    const archived = await setCaseArchived(user.id, kase.id, true);
    expect(archived?.archived_at).not.toBeNull();
    const runRow = await queryOne<{ status: string; error: string }>(`select status, error from audit_runs where id = $1`, [runId]);
    expect(runRow).toEqual({ status: 'cancelled', error: 'case_archived' });
    expect((await getQuotaSnapshot(user.id)).auditsUsed).toBe(0);
  });
});

describe('per-plan filing limits (links and private notes)', () => {
  let free: Awaited<ReturnType<typeof createTestUser>>;
  let pro: Awaited<ReturnType<typeof createTestUser>>;
  let ultra: Awaited<ReturnType<typeof createTestUser>>;

  beforeAll(async () => {
    await resetDb();
    free = await createTestUser();
    pro = await createTestUser();
    ultra = await createTestUser();
    await setSubscription(pro.id, 'pro');
    await setSubscription(ultra.id, 'ultra');
  });

  afterAll(async () => {
    await closeDb();
  });

  it('enforces Free limits: up to 3 links and 3,000 note characters', async () => {
    const ok = await createCase(free.id, sampleCaseInput({ links: links(3), notes: notes(3000) }));
    expect(ok.links).toHaveLength(3);
    expect(ok.notes).toHaveLength(3000);

    const tooManyLinks = await expectRunError(
      createCase(free.id, sampleCaseInput({ links: links(4) })),
      'CASE_LIMIT',
      { plan: 'free', feature: 'links', max_links: 3 },
    );
    expect(tooManyLinks.message).toContain('Free plan allows up to 3 links per filing (4 supplied)');

    const tooManyNotes = await expectRunError(
      createCase(free.id, sampleCaseInput({ notes: notes(3001) })),
      'CASE_LIMIT',
      { plan: 'free', feature: 'notes', notes_limit: 3000 },
    );
    expect(tooManyNotes.message).toContain('3,000 characters of private notes');

    // Updates enforce the same limits.
    await expectRunError(updateCase(free.id, ok.id, { links: links(4) }), 'CASE_LIMIT', { feature: 'links', max_links: 3 });
    await expectRunError(updateCase(free.id, ok.id, { notes: notes(3001) }), 'CASE_LIMIT', { feature: 'notes', notes_limit: 3000 });
    const updated = await updateCase(free.id, ok.id, { links: links(2), notes: 'short' });
    expect(updated?.links).toHaveLength(2);
    expect(updated?.notes).toBe('short');

    // A rejected update leaves the row unchanged.
    const after = await getCaseForUser(ok.id, free.id);
    expect(after?.links).toHaveLength(2);
  });

  it('enforces Pro limits: 10 links and 8,000 note characters', async () => {
    const ok = await createCase(pro.id, sampleCaseInput({ links: links(10), notes: notes(8000) }));
    expect(ok.links).toHaveLength(10);
    await expectRunError(createCase(pro.id, sampleCaseInput({ title: 'Over', links: links(11) })), 'CASE_LIMIT', {
      plan: 'pro',
      feature: 'links',
      max_links: 10,
    });
    await expectRunError(createCase(pro.id, sampleCaseInput({ title: 'Over', notes: notes(8001) })), 'CASE_LIMIT', {
      plan: 'pro',
      feature: 'notes',
      notes_limit: 8000,
    });
    await expectRunError(updateCase(pro.id, ok.id, { links: links(11) }), 'CASE_LIMIT', { feature: 'links', max_links: 10 });
    await expectRunError(updateCase(pro.id, ok.id, { notes: notes(8001) }), 'CASE_LIMIT', { feature: 'notes', notes_limit: 8000 });
  });

  it('enforces Ultra limits: 25 links and 20,000 note characters', async () => {
    const ok = await createCase(ultra.id, sampleCaseInput({ links: links(25), notes: notes(20000) }));
    expect(ok.links).toHaveLength(25);
    await expectRunError(createCase(ultra.id, sampleCaseInput({ title: 'Over', links: links(26) })), 'CASE_LIMIT', {
      plan: 'ultra',
      feature: 'links',
      max_links: 25,
    });
    await expectRunError(createCase(ultra.id, sampleCaseInput({ title: 'Over', notes: notes(20001) })), 'CASE_LIMIT', {
      plan: 'ultra',
      feature: 'notes',
      notes_limit: 20000,
    });
    await expectRunError(updateCase(ultra.id, ok.id, { notes: notes(20001) }), 'CASE_LIMIT', { feature: 'notes', notes_limit: 20000 });
  });

  it('downgrading re-applies lower limits to future edits but does not truncate existing data', async () => {
    const created = await createCase(pro.id, sampleCaseInput({ title: 'Downgrade Case', links: links(8) }));
    await setSubscription(pro.id, 'free');
    // Existing row keeps its 8 links.
    expect((await getCaseForUser(created.id, pro.id))?.links).toHaveLength(8);
    // Editing an unrelated field with no links/notes in the patch is allowed.
    const titleOnly = await updateCase(pro.id, created.id, { title: 'Renamed After Downgrade' });
    expect(titleOnly?.title).toBe('Renamed After Downgrade');
    // A new filing must respect Free limits.
    await expectRunError(createCase(pro.id, sampleCaseInput({ title: 'New On Free', links: links(4) })), 'CASE_LIMIT', {
      plan: 'free',
      feature: 'links',
      max_links: 3,
    });
    await setSubscription(pro.id, 'pro');
  });

  it('request schemas enforce structural caps (25 links, 20,000 notes) and URL rules', () => {
    const base = {
      title: 'Schema Case',
      one_liner: 'A valid one-liner for validation',
      description: 'A description that is comfortably longer than twenty characters.',
      customer: 'Dental clinics',
      business_model: 'SaaS',
    };
    expect(caseFieldsSchema.safeParse({ ...base, links: links(25), notes: notes(20000) }).success).toBe(true);
    const overLinks = caseFieldsSchema.safeParse({ ...base, links: links(26) });
    expect(overLinks.success).toBe(false);
    expect(overLinks.error?.issues[0]?.message).toContain('at most 25 links');
    const overNotes = caseFieldsSchema.safeParse({ ...base, notes: notes(20001) });
    expect(overNotes.success).toBe(false);
    const badUrl = caseFieldsSchema.safeParse({ ...base, links: ['ftp://example.com/file'] });
    expect(badUrl.success).toBe(false);
    const jsUrl = caseFieldsSchema.safeParse({ ...base, links: ['javascript:alert(1)'] });
    expect(jsUrl.success).toBe(false);
    const tooLong = caseFieldsSchema.safeParse({ ...base, title: 'x'.repeat(121) });
    expect(tooLong.success).toBe(false);
    const defaults = caseFieldsSchema.parse(base);
    expect(defaults.links).toEqual([]);
    expect(defaults.notes).toBe('');
    expect(patchCaseSchema.safeParse({ links: links(26) }).success).toBe(false);
    expect(patchCaseSchema.safeParse({ title: 'Only a title' }).success).toBe(true);
    expect(patchCaseSchema.safeParse({}).success).toBe(true);
  });
});

describe('case route handlers', () => {
  let user: Awaited<ReturnType<typeof createTestUser>>;
  let other: Awaited<ReturnType<typeof createTestUser>>;
  let caseId = '';

  beforeAll(async () => {
    await resetDb();
    user = await createTestUser();
    other = await createTestUser();
  });

  afterAll(async () => {
    authAs(null);
    await closeDb();
  });

  it('requires authentication for every case endpoint', async () => {
    authAs(null);
    const list = await listCasesRoute(getRequest('/api/cases'));
    expect(list.status).toBe(401);
    expect((await readJson<ErrorLike>(list)).error.code).toBe('UNAUTHENTICATED');

    const create = await createCaseRoute(jsonRequest('/api/cases', 'POST', sampleCaseInput()));
    expect(create.status).toBe(401);

    const get = await getCaseRoute(getRequest('/api/cases/00000000-0000-0000-0000-000000000000'), params({ id: '00000000-0000-0000-0000-000000000000' }));
    expect(get.status).toBe(401);

    const patch = await patchCaseRoute(jsonRequest('/api/cases/x', 'PATCH', { title: 'X' }), params({ id: 'x' }));
    expect(patch.status).toBe(401);

    const del = await deleteCaseRoute(jsonRequest('/api/cases/x', 'DELETE'), params({ id: 'x' }));
    expect(del.status).toBe(401);
  });

  it('creates, lists, reads and patches cases over HTTP', async () => {
    authAs(user.token);

    const badOrigin = await createCaseRoute(
      jsonRequest('/api/cases', 'POST', sampleCaseInput(), { origin: 'https://evil.example' }),
    );
    expect(badOrigin.status).toBe(403);
    expect((await readJson<ErrorLike>(badOrigin)).error.code).toBe('BAD_ORIGIN');

    const invalid = await createCaseRoute(jsonRequest('/api/cases', 'POST', { title: 'x' }));
    expect(invalid.status).toBe(400);
    const invalidBody = await readJson<ErrorLike>(invalid);
    expect(invalidBody.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(invalidBody.error.details)).toBe(true);

    const created = await createCaseRoute(jsonRequest('/api/cases', 'POST', sampleCaseInput({ title: 'Route Case' })));
    expect(created.status).toBe(201);
    const createdBody = await readJson<{ case: { id: string; title: string; user_id: string } }>(created);
    caseId = createdBody.case.id;
    expect(createdBody.case.title).toBe('Route Case');
    expect(createdBody.case.user_id).toBe(user.id);

    const list = await listCasesRoute(getRequest('/api/cases'));
    expect(list.status).toBe(200);
    const listBody = await readJson<{ cases: { id: string; latest_run: unknown }[] }>(list);
    expect(listBody.cases.map((c) => c.id)).toEqual([caseId]);
    expect(listBody.cases[0]!.latest_run).toBeNull();

    const detail = await getCaseRoute(getRequest(`/api/cases/${caseId}`), params({ id: caseId }));
    expect(detail.status).toBe(200);
    const detailBody = await readJson<{ case: { id: string; title: string }; runs: unknown[] }>(detail);
    expect(detailBody.case.title).toBe('Route Case');
    expect(detailBody.runs).toEqual([]);

    const patched = await patchCaseRoute(
      jsonRequest(`/api/cases/${caseId}`, 'PATCH', { title: 'Route Case v2', links: ['https://example.com/a'] }),
      params({ id: caseId }),
    );
    expect(patched.status).toBe(200);
    expect((await readJson<{ case: { title: string; links: string[] } }>(patched)).case).toMatchObject({
      title: 'Route Case v2',
      links: ['https://example.com/a'],
    });

    const empty = await patchCaseRoute(jsonRequest(`/api/cases/${caseId}`, 'PATCH', {}), params({ id: caseId }));
    expect(empty.status).toBe(400);
    expect((await readJson<ErrorLike>(empty)).error.code).toBe('EMPTY_UPDATE');

    // Free plan: 4 links on update → RunError CASE_LIMIT mapped to HTTP 403.
    const overLinks = await patchCaseRoute(
      jsonRequest(`/api/cases/${caseId}`, 'PATCH', { links: links(4) }),
      params({ id: caseId }),
    );
    expect(overLinks.status).toBe(403);
    const overBody = await readJson<ErrorLike>(overLinks);
    expect(overBody.error.code).toBe('CASE_LIMIT');
    expect(overBody.error.details).toMatchObject({ plan: 'free', feature: 'links', max_links: 3 });

    // Structural schema rejection via route → 400 VALIDATION_ERROR.
    const structural = await patchCaseRoute(
      jsonRequest(`/api/cases/${caseId}`, 'PATCH', { links: links(26) }),
      params({ id: caseId }),
    );
    expect(structural.status).toBe(400);
    expect((await readJson<ErrorLike>(structural)).error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 404 for unknown, malformed, archived or other users’ cases', async () => {
    authAs(user.token);
    for (const id of ['00000000-0000-0000-0000-000000000000', 'not-a-uuid']) {
      const res = await getCaseRoute(getRequest(`/api/cases/${id}`), params({ id }));
      expect(res.status).toBe(404);
      const patch = await patchCaseRoute(jsonRequest(`/api/cases/${id}`, 'PATCH', { title: 'Valid Title' }), params({ id }));
      expect(patch.status).toBe(404);
    }

    authAs(other.token);
    const foreign = await getCaseRoute(getRequest(`/api/cases/${caseId}`), params({ id: caseId }));
    expect(foreign.status).toBe(404);
    const foreignPatch = await patchCaseRoute(
      jsonRequest(`/api/cases/${caseId}`, 'PATCH', { title: 'Stolen Case' }),
      params({ id: caseId }),
    );
    expect(foreignPatch.status).toBe(404);
    const foreignDelete = await deleteCaseRoute(jsonRequest(`/api/cases/${caseId}`, 'DELETE'), params({ id: caseId }));
    expect(foreignDelete.status).toBe(404);
  });

  it('archives on DELETE, hides archived cases from the default list and includes them with ?archived=1', async () => {
    authAs(user.token);
    const del = await deleteCaseRoute(jsonRequest(`/api/cases/${caseId}`, 'DELETE'), params({ id: caseId }));
    expect(del.status).toBe(200);
    const delBody = await readJson<{ ok: boolean; archived: boolean; case: { archived_at: string } }>(del);
    expect(delBody.ok).toBe(true);
    expect(delBody.archived).toBe(true);
    expect(delBody.case.archived_at).toBeTruthy();

    // Archiving is idempotent: the original archive timestamp is preserved.
    const again = await deleteCaseRoute(jsonRequest(`/api/cases/${caseId}`, 'DELETE'), params({ id: caseId }));
    expect(again.status).toBe(200);
    expect((await readJson<{ case: { archived_at: string } }>(again)).case.archived_at).toBe(delBody.case.archived_at);

    const active = await listCasesRoute(getRequest('/api/cases'));
    expect((await readJson<{ cases: unknown[] }>(active)).cases).toHaveLength(0);

    const withArchived = await listCasesRoute(getRequest('/api/cases?archived=1'));
    const archivedList = await readJson<{ cases: { id: string; archived_at: string | null }[] }>(withArchived);
    expect(archivedList.cases.map((c) => c.id)).toEqual([caseId]);
    expect(archivedList.cases[0]!.archived_at).not.toBeNull();
  });

  it('reports the latest run verdict and score in the case list', async () => {
    // Insert a completed case/run directly for the other user.
    const freshUser = await createTestUser();
    const freshCase = await insertCase({ userId: freshUser.id, input: { title: 'With Report' } });
    await insertRun({ userId: freshUser.id, caseId: freshCase, status: 'completed', report: makeReport() });

    authAs(freshUser.token);
    const res = await listCasesRoute(getRequest('/api/cases'));
    expect(res.status).toBe(200);
    const body = await readJson<{
      cases: { id: string; status: string; latest_run: { status: string; verdict: string; score: number; progress: number } }[];
    }>(res);
    expect(body.cases).toHaveLength(1);
    expect(body.cases[0]!.status).toBe('ready');
    expect(body.cases[0]!.latest_run).toMatchObject({ status: 'completed', verdict: 'PIVOT', score: 61.2, progress: 100 });

    // GET /api/cases/[id] includes the run list.
    const detail = await getCaseRoute(getRequest(`/api/cases/${freshCase}`), params({ id: freshCase }));
    const detailBody = await readJson<{ runs: { verdict: string | null; score: number | null; status: string }[] }>(detail);
    expect(detailBody.runs).toHaveLength(1);
    expect(detailBody.runs[0]).toMatchObject({ verdict: 'PIVOT', score: 61.2, status: 'completed' });
  });

  it('blocks case creation for unverified users when email verification is required', async () => {
    const unverified = await createTestUser({ verified: false });
    const prev = process.env.REQUIRE_EMAIL_VERIFICATION;
    process.env.REQUIRE_EMAIL_VERIFICATION = 'true';
    try {
      authAs(unverified.token);
      const res = await createCaseRoute(jsonRequest('/api/cases', 'POST', sampleCaseInput()));
      expect(res.status).toBe(403);
      expect((await readJson<ErrorLike>(res)).error.code).toBe('EMAIL_NOT_VERIFIED');
    } finally {
      process.env.REQUIRE_EMAIL_VERIFICATION = prev;
      authAs(null);
    }
  });
});
