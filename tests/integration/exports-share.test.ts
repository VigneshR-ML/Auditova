import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';

vi.mock('next/headers', async () => {
  const { cookieJar } = await import('./helpers');
  return {
    cookies: async () => ({
      get: (name: string) => (name === 'auditova_session' && cookieJar.token ? { name, value: cookieJar.token } : undefined),
    }),
  };
});

import { closeDb, query, queryOne } from '@/lib/db';
import {
  buildEnvelope,
  envelopeToCsv,
  verifyEnvelope,
  type EvidenceEnvelope,
} from '@/lib/courtroom/envelope';
import { buildRunPayload } from '@/lib/run-service';
import { getRunForUser, getSharedRunByToken, listEvidenceByRun } from '@/lib/repo';
import { GET as exportRoute } from '@/app/api/runs/[id]/export/route';
import { POST as shareRoute } from '@/app/api/runs/[id]/share/route';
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
  setSubscription,
  type ErrorLike,
  type TestUser,
} from './helpers';
import { makeReport } from '../unit/fixtures';

const ORIGINAL_SIGNING_SECRET = process.env.ENVELOPE_SIGNING_SECRET;
afterEach(() => {
  if (ORIGINAL_SIGNING_SECRET === undefined) delete process.env.ENVELOPE_SIGNING_SECRET;
  else process.env.ENVELOPE_SIGNING_SECRET = ORIGINAL_SIGNING_SECRET;
});

async function eventsFor(userId: string, name: string): Promise<{ props: Record<string, unknown> }[]> {
  return query<{ props: Record<string, unknown> }>(
    `select props from product_events where user_id = $1 and name = $2 order by id`,
    [userId, name],
  );
}

describe('evidence exports and share links', () => {
  let free: TestUser;
  let pro: TestUser;
  let ultra: TestUser;
  let other: TestUser;
  let freeCase: string;
  let proCase: string;
  let ultraCase: string;
  let otherCase: string;
  let freeRun: string;
  let proRun: string;
  let ultraRun: string;
  let otherRun: string;
  let proQueuedRun: string;

  beforeAll(async () => {
    await resetDb();
    free = await createTestUser();
    pro = await createTestUser();
    ultra = await createTestUser();
    other = await createTestUser();
    await setSubscription(pro.id, 'pro');
    await setSubscription(ultra.id, 'ultra');

    freeCase = await insertCase({ userId: free.id });
    proCase = await insertCase({ userId: pro.id });
    ultraCase = await insertCase({ userId: ultra.id });
    otherCase = await insertCase({ userId: other.id });

    freeRun = (await insertRun({ userId: free.id, caseId: freeCase, status: 'completed' })).runId;
    proRun = (await insertRun({ userId: pro.id, caseId: proCase, status: 'completed' })).runId;
    ultraRun = (await insertRun({ userId: ultra.id, caseId: ultraCase, status: 'completed' })).runId;
    otherRun = (await insertRun({ userId: other.id, caseId: otherCase, status: 'completed' })).runId;
    proQueuedRun = (await insertRun({ userId: pro.id, caseId: proCase, status: 'queued' })).runId;
  });

  afterAll(async () => {
    authAs(null);
    await closeDb();
  });

  describe('GET /api/runs/[id]/export', () => {
    it('requires a session', async () => {
      authAs(null);
      const res = await exportRoute(getRequest(`/api/runs/${proRun}/export`), params({ id: proRun }));
      expect(res.status).toBe(401);
      expect((await readJson<ErrorLike>(res)).error.code).toBe('UNAUTHENTICATED');
    });

    it('returns 404 for unknown, malformed, or another user’s runs', async () => {
      authAs(pro.token);
      for (const id of ['00000000-0000-0000-0000-000000000000', 'not-a-uuid']) {
        const res = await exportRoute(getRequest(`/api/runs/${id}/export`), params({ id }));
        expect(res.status).toBe(404);
        expect((await readJson<ErrorLike>(res)).error.code).toBe('NOT_FOUND');
      }
      const foreign = await exportRoute(getRequest(`/api/runs/${otherRun}/export`), params({ id: otherRun }));
      expect(foreign.status).toBe(404);
    });

    it('refuses export for Free accounts with 402 UPGRADE_REQUIRED', async () => {
      authAs(free.token);
      const res = await exportRoute(getRequest(`/api/runs/${freeRun}/export`), params({ id: freeRun }));
      expect(res.status).toBe(402);
      const body = await readJson<ErrorLike>(res);
      expect(body.error.code).toBe('UPGRADE_REQUIRED');
      expect(body.error.details).toMatchObject({ plan: 'free', feature: 'exports' });
      expect(body.error.message).toContain('Pro');
      // No download happened and nothing was logged as an export.
      expect(await eventsFor(free.id, 'export_downloaded')).toHaveLength(0);
    });

    it('refuses export until the hearing is sealed', async () => {
      authAs(pro.token);
      const res = await exportRoute(getRequest(`/api/runs/${proQueuedRun}/export`), params({ id: proQueuedRun }));
      expect(res.status).toBe(409);
      expect((await readJson<ErrorLike>(res)).error.code).toBe('RUN_NOT_COMPLETE');
    });

    it('downloads a verifiable Evidence Envelope JSON for Pro (default and format=json)', async () => {
      authAs(pro.token);
      for (const suffix of ['', '?format=envelope', '?format=json']) {
        const res = await exportRoute(getRequest(`/api/runs/${proRun}/export${suffix}`), params({ id: proRun }));
        expect(res.status).toBe(200);
        expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
        expect(res.headers.get('content-disposition')).toBe(
          `attachment; filename="auditova-${proRun.slice(0, 8)}-evidence-envelope.json"`,
        );
        expect(res.headers.get('cache-control')).toBe('no-store');

        const envelope = (await res.json()) as EvidenceEnvelope;
        expect(envelope.schema).toBe('auditova.evidence-envelope/v1');
        expect(envelope.metadata.id).toBe(proRun);
        expect(envelope.metadata.case_title).toBe('LedgerLens');
        expect(envelope.source_manifest).toHaveLength(2);
        expect(envelope.source_manifest.map((s) => s.evidence_code)).toEqual(['EV-01', 'EV-02']);
        expect(envelope.claims).toHaveLength(21);
        expect(envelope.evidence).toHaveLength(20);
        expect(envelope.assessment.verdict).toBe('PIVOT');
        expect(envelope.metadata.signature).toBeUndefined();
        expect(verifyEnvelope(envelope)).toEqual({ ok: true, integrity_ok: true, signature_ok: null, errors: [] });
      }

      const events = await eventsFor(pro.id, 'export_downloaded');
      expect(events).toHaveLength(3);
      expect(events[0]!.props).toMatchObject({ run_id: proRun, format: 'envelope' });
      expect(events[2]!.props).toMatchObject({ run_id: proRun, format: 'json' });
    });

    it('maps the envelope source manifest to the stored evidence rows and hashes', async () => {
      authAs(pro.token);
      const res = await exportRoute(getRequest(`/api/runs/${proRun}/export`), params({ id: proRun }));
      const envelope = (await res.json()) as EvidenceEnvelope;
      const docs = await listEvidenceByRun(proRun);
      for (const doc of docs) {
        const manifest = envelope.source_manifest.find((s) => s.evidence_code === doc.code)!;
        expect(manifest.url).toBe(doc.url);
        expect(manifest.file_hash).toBe(doc.content_hash);
        expect(manifest.source).toBe(doc.source);
      }
      // Integrity hash is recomputable from the exported bytes (deterministic across requests).
      const again = (await (
        await exportRoute(getRequest(`/api/runs/${proRun}/export`), params({ id: proRun }))
      ).json()) as EvidenceEnvelope;
      expect(again.metadata.integrity_hash).toBe(envelope.metadata.integrity_hash);
    });

    it('signs the envelope when ENVELOPE_SIGNING_SECRET is configured', async () => {
      process.env.ENVELOPE_SIGNING_SECRET = 'integration-signing-secret';
      authAs(pro.token);
      const res = await exportRoute(getRequest(`/api/runs/${proRun}/export`), params({ id: proRun }));
      expect(res.status).toBe(200);
      const envelope = (await res.json()) as EvidenceEnvelope;
      expect(envelope.metadata.signature).toMatchObject({ alg: 'HMAC-SHA256' });
      expect(envelope.metadata.signature!.value).toMatch(/^[0-9a-f]{64}$/);

      expect(verifyEnvelope(envelope, 'integration-signing-secret')).toEqual({
        ok: true,
        integrity_ok: true,
        signature_ok: true,
        errors: [],
      });
      expect(verifyEnvelope(envelope, 'wrong-secret').ok).toBe(false);
      expect(verifyEnvelope(envelope).ok).toBe(false);

      // The signature does not change the integrity hash.
      const unsigned = buildEnvelope({
        report: makeReport(),
        evidence: await listEvidenceByRun(proRun),
        runId: proRun,
      });
      expect(envelope.metadata.integrity_hash).toBe(unsigned.metadata.integrity_hash);
      // Tampering with a claim is detected offline.
      const tampered = JSON.parse(JSON.stringify(envelope)) as EvidenceEnvelope;
      tampered.claims[0]!.text = 'Edited after export';
      expect(verifyEnvelope(tampered, 'integration-signing-secret').ok).toBe(false);
    });

    it('downloads a spreadsheet-safe CSV with a BOM', async () => {
      authAs(pro.token);
      const res = await exportRoute(getRequest(`/api/runs/${proRun}/export?format=csv`), params({ id: proRun }));
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toBe('text/csv; charset=utf-8');
      expect(res.headers.get('content-disposition')).toBe(
        `attachment; filename="auditova-${proRun.slice(0, 8)}-claims.csv"`,
      );
      expect(res.headers.get('cache-control')).toBe('no-store');

      // res.text() strips the UTF-8 BOM per the Fetch spec, so inspect raw bytes.
      const bytes = new Uint8Array(await res.arrayBuffer());
      expect(Array.from(bytes.slice(0, 3))).toEqual([0xef, 0xbb, 0xbf]);
      const csv = Buffer.from(bytes).toString('utf8');
      expect(csv.startsWith('\uFEFF')).toBe(true);
      expect(csv.endsWith('\r\n')).toBe(true);
      const lines = csv.slice(1).trimEnd().split('\r\n');
      // header + 20 cited claims + 1 uncited claim + 2 sources
      expect(lines).toHaveLength(24);
      expect(lines[0]).toBe(
        'record_type,id,where,claim_or_title,grounded,evidence_code,quote,citation_status,similarity,source_url,source,file_hash',
      );
      expect(lines.filter((l) => l.startsWith('claim,')).length).toBe(21);
      expect(lines.filter((l) => l.startsWith('source,')).length).toBe(2);

      // Matches the library renderer byte-for-byte.
      const envelope = buildEnvelope({
        report: makeReport(),
        evidence: await listEvidenceByRun(proRun),
        runId: proRun,
      });
      expect(csv).toBe(envelopeToCsv(envelope));

      const events = await eventsFor(pro.id, 'export_downloaded');
      expect(events.at(-1)!.props).toMatchObject({ run_id: proRun, format: 'csv' });
    });

    it('rejects unsupported formats with 400 INVALID_FORMAT without logging a download', async () => {
      authAs(pro.token);
      const before = (await eventsFor(pro.id, 'export_downloaded')).length;
      for (const format of ['xml', 'pdf', 'CSV']) {
        const res = await exportRoute(getRequest(`/api/runs/${proRun}/export?format=${format}`), params({ id: proRun }));
        expect(res.status).toBe(400);
        expect((await readJson<ErrorLike>(res)).error.code).toBe('INVALID_FORMAT');
      }
      expect(await eventsFor(pro.id, 'export_downloaded')).toHaveLength(before);
    });

    it('allows Ultra accounts to export', async () => {
      authAs(ultra.token);
      const res = await exportRoute(getRequest(`/api/runs/${ultraRun}/export`), params({ id: ultraRun }));
      expect(res.status).toBe(200);
      expect(verifyEnvelope((await res.json()) as EvidenceEnvelope).ok).toBe(true);
    });
  });

  describe('POST /api/runs/[id]/share', () => {
    const sharePost = (runId: string, body: unknown, headers: Record<string, string> = {}) =>
      shareRoute(jsonRequest(`/api/runs/${runId}/share`, 'POST', body, headers), params({ id: runId }));

    it('requires a session and same-origin + valid body', async () => {
      authAs(null);
      const anon = await sharePost(proRun, { enabled: true });
      expect(anon.status).toBe(401);

      authAs(pro.token);
      const crossOrigin = await sharePost(proRun, { enabled: true }, { origin: 'https://evil.example' });
      expect(crossOrigin.status).toBe(403);
      expect((await readJson<ErrorLike>(crossOrigin)).error.code).toBe('BAD_ORIGIN');

      const crossSite = await sharePost(proRun, { enabled: true }, { 'sec-fetch-site': 'cross-site' });
      expect(crossSite.status).toBe(403);

      const invalid = await sharePost(proRun, { enabled: 'yes' });
      expect(invalid.status).toBe(400);
      expect((await readJson<ErrorLike>(invalid)).error.code).toBe('VALIDATION_ERROR');

      const missing = await sharePost(proRun, {});
      expect(missing.status).toBe(400);
    });

    it('returns 404 for foreign/unknown runs and 409 before completion', async () => {
      authAs(pro.token);
      const foreign = await sharePost(otherRun, { enabled: true });
      expect(foreign.status).toBe(404);
      const unknown = await sharePost('00000000-0000-0000-0000-000000000000', { enabled: true });
      expect(unknown.status).toBe(404);
      const queued = await sharePost(proQueuedRun, { enabled: true });
      expect(queued.status).toBe(409);
      expect((await readJson<ErrorLike>(queued)).error.code).toBe('RUN_NOT_COMPLETE');
    });

    it('refuses enabling a share link for Free accounts (402, feature share) and leaves the run private', async () => {
      authAs(free.token);
      const res = await sharePost(freeRun, { enabled: true });
      expect(res.status).toBe(402);
      const body = await readJson<ErrorLike>(res);
      expect(body.error.code).toBe('UPGRADE_REQUIRED');
      expect(body.error.details).toMatchObject({ plan: 'free', feature: 'share' });
      const row = await queryOne<{ share_enabled: boolean; share_token: string | null }>(
        `select share_enabled, share_token from audit_runs where id = $1`,
        [freeRun],
      );
      expect(row).toEqual({ share_enabled: false, share_token: null });
      // Disabling is a harmless no-op even on Free.
      const off = await sharePost(freeRun, { enabled: false });
      expect(off.status).toBe(200);
      expect(await readJson(off)).toEqual({ share_enabled: false, share_url: null });
    });

    it('enables, reuses, disables and re-enables a read-only public link for Pro', async () => {
      authAs(pro.token);
      const enabled = await sharePost(proRun, { enabled: true });
      expect(enabled.status).toBe(200);
      const enabledBody = await readJson<{ share_enabled: boolean; share_url: string }>(enabled);
      expect(enabledBody.share_enabled).toBe(true);
      const token = enabledBody.share_url.replace(/^\/share\//, '');
      expect(enabledBody.share_url).toBe(`/share/${token}`);
      expect(token).toMatch(/^[A-Za-z0-9_-]{24}$/);

      const createdEvents = await eventsFor(pro.id, 'share_link_created');
      expect(createdEvents).toHaveLength(1);
      expect(createdEvents[0]!.props).toMatchObject({ run_id: proRun });

      // Public reader resolves the run, sealed report and evidence by token.
      const shared = await getSharedRunByToken(token);
      expect(shared?.run.id).toBe(proRun);
      expect(shared?.run.share_enabled).toBe(true);
      expect(shared?.run.share_token).toBe(token);
      expect(shared?.report.report.verdict).toBe('PIVOT');
      expect(shared?.evidence).toHaveLength(2);
      expect(shared?.evidence.map((e) => e.code)).toEqual(['EV-01', 'EV-02']);
      // Unknown, malformed and short tokens resolve to nothing.
      expect(await getSharedRunByToken('nope')).toBeNull();
      expect(await getSharedRunByToken(`${token}x`)).toBeNull();
      expect(await getSharedRunByToken('a'.repeat(200))).toBeNull();

      // Re-enabling returns the same token and does not log another creation.
      const again = await sharePost(proRun, { enabled: true });
      expect(again.status).toBe(200);
      expect(await readJson(again)).toEqual({ share_enabled: true, share_url: `/share/${token}` });
      expect(await eventsFor(pro.id, 'share_link_created')).toHaveLength(1);

      // Disable → link stops resolving immediately, token is kept for re-enable.
      const disabled = await sharePost(proRun, { enabled: false });
      expect(disabled.status).toBe(200);
      expect(await readJson(disabled)).toEqual({ share_enabled: false, share_url: null });
      expect(await getSharedRunByToken(token)).toBeNull();
      const row = await queryOne<{ share_enabled: boolean; share_token: string }>(
        `select share_enabled, share_token from audit_runs where id = $1`,
        [proRun],
      );
      expect(row).toEqual({ share_enabled: false, share_token: token });

      const reenabled = await sharePost(proRun, { enabled: true });
      expect(await readJson(reenabled)).toEqual({ share_enabled: true, share_url: `/share/${token}` });
      expect(await getSharedRunByToken(token)).not.toBeNull();
      expect(await eventsFor(pro.id, 'share_link_created')).toHaveLength(1);
    });

    it('does not resolve incomplete runs even if a token were present', async () => {
      const token = 'staleTokenForQueuedRun1234';
      await query(`update audit_runs set share_enabled = true, share_token = $2 where id = $1`, [proQueuedRun, token]);
      expect(await getSharedRunByToken(token)).toBeNull();
      await query(`update audit_runs set share_enabled = false, share_token = null where id = $1`, [proQueuedRun]);
    });

    it('even after a downgrade to Free, existing share links stay readable until disabled', async () => {
      const temp = await createTestUser();
      await setSubscription(temp.id, 'pro');
      const tempCase = await insertCase({ userId: temp.id });
      const { runId } = await insertRun({ userId: temp.id, caseId: tempCase, status: 'completed' });
      authAs(temp.token);
      const enabled = await sharePost(runId, { enabled: true });
      const token = (await readJson<{ share_url: string }>(enabled)).share_url.replace('/share/', '');
      expect(await getSharedRunByToken(token)).not.toBeNull();

      await setSubscription(temp.id, 'free');
      expect(await getSharedRunByToken(token)).not.toBeNull();
      // A downgraded account cannot turn sharing back on after disabling it.
      await sharePost(runId, { enabled: false });
      const blocked = await sharePost(runId, { enabled: true });
      expect(blocked.status).toBe(402);
    });
  });

  describe('buildRunPayload entitlements', () => {
    it('reports plan entitlements, share URL only while enabled, and report only when complete', async () => {
      const freeRunRecord = (await getRunForUser(freeRun, free.id))!;
      const freePayload = await buildRunPayload(freeRunRecord, free.id);
      expect(freePayload.entitlements).toEqual({ plan: 'free', exports: false, share: false, share_url: null });
      expect(freePayload.report?.report.verdict).toBe('PIVOT');
      expect(freePayload.evidence).toHaveLength(2);

      const proRunRecord = (await getRunForUser(proRun, pro.id))!;
      const proPayload = await buildRunPayload(proRunRecord, pro.id);
      expect(proPayload.entitlements).toMatchObject({ plan: 'pro', exports: true, share: true });
      expect(proPayload.entitlements.share_url).toMatch(/^\/share\/[A-Za-z0-9_-]{24}$/);

      const queuedRecord = (await getRunForUser(proQueuedRun, pro.id))!;
      const queuedPayload = await buildRunPayload(queuedRecord, pro.id);
      expect(queuedPayload.report).toBeNull();
      expect(queuedPayload.run.status).toBe('queued');

      const ultraRunRecord = (await getRunForUser(ultraRun, ultra.id))!;
      const ultraPayload = await buildRunPayload(ultraRunRecord, ultra.id);
      expect(ultraPayload.entitlements).toEqual({ plan: 'ultra', exports: true, share: true, share_url: null });
    });
  });
});
