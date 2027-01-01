// Live end-to-end smoke test. Skipped unless LIVE_SMOKE=1 so `npm test` stays
// offline and deterministic. With LIVE_SMOKE=1 it creates a throwaway user and
// case in the configured test database, runs a full hearing through the real
// pipeline (rules engine + whichever search/LLM keys are configured) and
// asserts the invariants a production hearing must satisfy.
//
//   LIVE_SMOKE=1 TEST_DATABASE_URL=postgres://... npm run test:live
//
// The hearing makes outbound requests to keyless public sources (Hacker News,
// GitHub, Wikipedia, arXiv, Product Hunt), so run it on a networked machine.
import { describe, it, expect } from 'vitest';
import { closeDb, execute, query, queryOne } from '@/lib/db';
import { advanceRun, createAuditRun, getRunRecord } from '@/lib/pipeline/runner';
import { buildEnvelope, verifyEnvelope } from '@/lib/courtroom/envelope';
import { DIMENSIONS, EVIDENCE_CAP, dimensionConfig, verdictForScore } from '@/lib/courtroom/scoring';
import type { EvidenceRow, ReportPayload, RunRecord } from '@/lib/types';

const LIVE = process.env.LIVE_SMOKE === '1';
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

type EnvelopeDoc = Pick<
  EvidenceRow,
  'code' | 'source' | 'source_label' | 'url' | 'title' | 'author' | 'published_at' | 'snippet' | 'content_hash' | 'retrieved_at'
>;

describe.runIf(LIVE)('live hearing smoke', () => {
  it('runs a full hearing to completion and satisfies every citation and scoring invariant', async () => {
    const stamp = Date.now();
    const email = `live-smoke-${stamp}@auditova.test`;
    let userId: string | null = null;
    try {
      const user = await queryOne<{ id: string }>(
        `insert into users (email, name, email_verified_at) values ($1, 'Live Smoke', now()) returning id`,
        [email],
      );
      userId = user!.id;

      const kase = await queryOne<{ id: string }>(
        `insert into cases (user_id, title, one_liner, description, customer, business_model, price_point, stage, geography, founder_advantage, links, notes)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, '[]'::jsonb, '')
         returning id`,
        [
          userId,
          'LedgerLens Live Smoke',
          'Automated bookkeeping reconciliation for independent dental clinics',
          'Independent dental clinics reconcile insurance payments and clinic ledgers by hand in spreadsheets, which takes days each month and leads to missed payments and expensive accounting fixes.',
          'Independent dental clinic owners and office managers',
          'B2B SaaS subscription',
          '$299/month per clinic',
          'idea',
          'United States',
          'I managed my family dental clinic for six years and personally know 40 independent clinic owners.',
        ],
      );
      const caseId = kase!.id;

      let run: RunRecord = await createAuditRun(userId, caseId);
      expect(run.status).toBe('queued');
      expect(run.engine.length).toBeGreaterThan(0);

      // Drive the resumable step machine the way the client tick endpoint does.
      let ticks = 0;
      while (!TERMINAL.has(run.status) && ticks < 80) {
        const next = await advanceRun(run.id, { maxSteps: 1 });
        run = next ?? (await getRunRecord(run.id))!;
        ticks += 1;
      }

      expect(run.status).toBe('completed');
      expect(run.error).toBeNull();
      expect(run.progress).toBe(100);
      expect(ticks).toBeLessThan(80);

      const reportRow = await queryOne<{ report: ReportPayload }>(
        `select report from audit_reports where run_id = $1`,
        [run.id],
      );
      expect(reportRow?.report).toBeTruthy();
      const report = reportRow!.report;

      // ── Report structure ──────────────────────────────────────────────────
      expect(report.version).toBe(1);
      expect(report.case.title).toBe('LedgerLens Live Smoke');
      expect(report.engine.id.length).toBeGreaterThan(0);
      expect(report.engine.label.length).toBeGreaterThan(0);
      expect(report.executive_summary.length).toBeGreaterThan(20);
      expect(report.intake.riskiest_assumption.length).toBeGreaterThan(0);
      expect(Array.isArray(report.exhibits)).toBe(true);
      expect(Array.isArray(report.sources_queried)).toBe(true);
      expect(report.sources_queried.length).toBeGreaterThan(0);

      // ── Verdict / score consistency ───────────────────────────────────────
      expect(['BUILD', 'PIVOT', 'KILL']).toContain(report.verdict);
      expect(verdictForScore(report.score)).toBe(report.verdict);
      expect(report.scoring.verdict).toBe(report.verdict);
      expect(report.scoring.final_score).toBe(report.score);
      expect(report.scoring.raw_score).toBe(report.raw_score);
      expect(report.score).toBeLessThanOrEqual(report.raw_score + 0.05);
      expect(report.ruling.verdict).toBe(report.verdict);
      expect(report.ruling.headline.length).toBeGreaterThan(0);
      expect(report.ruling.kill_assumption.assumption.length).toBeGreaterThan(0);
      expect(report.ruling.kill_assumption.test.length).toBeGreaterThan(0);
      expect(report.ruling.action_plan.length).toBeGreaterThan(0);
      expect(report.ruling.reasons.length).toBeGreaterThan(0);

      // ── 14 dimensions + evidence caps ─────────────────────────────────────
      const dims = report.scoring.dimensions;
      expect(dims).toHaveLength(14);
      expect(dims.map((d) => d.key)).toEqual(DIMENSIONS.map((d) => d.key));
      expect(dims.reduce((sum, d) => sum + d.weight, 0)).toBe(100);
      for (const d of dims) {
        const cfg = dimensionConfig(d.key)!;
        expect(d.weight).toBe(cfg.weight);
        expect(d.score).toBeLessThanOrEqual(100);
        expect(d.score).toBeGreaterThanOrEqual(0);
        expect(d.score).toBeLessThanOrEqual(d.raw_score + 0.05);
        if (cfg.evidenceCap && d.evidence.length === 0) {
          expect(d.score).toBeLessThanOrEqual(EVIDENCE_CAP);
          expect(d.evidence_limited).toBe(true);
          expect(d.cap_applied).toBe(d.raw_score > EVIDENCE_CAP);
          if (d.cap_applied) expect(d.cap_reason).toContain('Capped at 30');
        } else if (d.evidence.length > 0) {
          expect(d.cap_applied).toBe(false);
          expect(d.evidence_limited).toBe(false);
        } else {
          // Only founder_market_fit may be uncapped with no external citation.
          expect(cfg.evidenceCap).toBe(false);
        }
      }
      // Weighted final score must be reproducible from the dimension scores.
      const recomputed =
        Math.round((dims.reduce((sum, d) => sum + d.weight * d.score, 0) / dims.reduce((sum, d) => sum + d.weight, 0)) * 10) / 10;
      expect(report.score).toBeCloseTo(recomputed, 1);

      // ── Citation-Faithfulness Guard invariants ────────────────────────────
      const guarded: { where: string; label: string; grounded: boolean; evidence: { code: string; quote: string }[]; citations: { code: string; status: string }[] }[] = [];
      for (const d of dims) guarded.push({ where: `dimension:${d.key}`, label: d.key, ...d });
      for (const e of report.exhibits) guarded.push({ where: `exhibit:${e.id}`, label: e.id, ...e });
      for (const side of ['prosecution', 'defense'] as const) {
        for (const p of report.debate.opening[side].points) guarded.push({ where: `opening.${side}`, label: p.id, ...p });
      }
      for (const round of report.debate.rounds) {
        for (const side of ['prosecution', 'defense'] as const) {
          for (const p of round[side].points) guarded.push({ where: `round${round.round}.${side}`, label: p.id, ...p });
        }
      }
      for (const r of report.ruling.reasons) guarded.push({ where: 'ruling.reason', label: r.title, ...r });

      for (const claim of guarded) {
        for (const c of claim.citations) {
          expect(['verified', 'fuzzy'], `${claim.where}/${claim.label} has an unguarded citation (${c.status})`).toContain(c.status);
        }
        expect(claim.grounded).toBe(claim.citations.length > 0);
        expect(claim.evidence).toHaveLength(claim.citations.length);
        if (!claim.grounded) expect(claim.evidence).toEqual([]);
      }

      const audit = report.citation_audit;
      expect(audit.total_claims).toBe(guarded.length);
      expect(audit.grounded_claims + audit.ungrounded_claims).toBe(audit.total_claims);
      expect(audit.verified + audit.fuzzy + audit.unverified + audit.missing_source).toBe(audit.total_citations);
      expect(audit.unverified).toBe(0);
      expect(audit.missing_source).toBe(0);
      expect(audit.total_citations).toBe(audit.verified + audit.fuzzy);
      expect(audit.grounded_claims).toBeGreaterThan(0);
      expect(audit.unverified_claims).toHaveLength(audit.ungrounded_claims);
      // `passed` is a pure function of grounding rate (>= 80%); thin-evidence
      // ideas legitimately produce a failed audit rather than hiding gaps.
      const expectedRate = Math.round((audit.grounded_claims / audit.total_claims) * 1000) / 1000;
      expect(audit.grounding_rate).toBe(expectedRate);
      expect(audit.passed).toBe(audit.grounding_rate >= 0.8);
      expect(audit.citation_accuracy).toBe(
        Math.round(((audit.verified + audit.fuzzy) / audit.total_citations) * 1000) / 1000,
      );
      expect(report.ruling.claims_verified).toBe(report.ruling.reasons.length > 0 && report.ruling.reasons.every((r) => r.grounded));

      // ── Evidence + envelope roundtrip ─────────────────────────────────────
      const docs = await query<EnvelopeDoc>(
        `select code, source, source_label, url, title, author, published_at, snippet, content_hash, retrieved_at
           from evidence_documents where run_id = $1 order by code asc`,
        [run.id],
      );
      expect(docs.length).toBeGreaterThan(0);
      const codes = new Set(docs.map((d) => d.code));
      for (const claim of guarded) {
        for (const c of claim.citations) expect(codes.has(c.code), `citation ${c.code} missing from evidence_documents`).toBe(true);
      }
      for (const d of report.evidence_by_source) expect(d.count).toBeGreaterThan(0);

      const secret = `live-smoke-signing-secret-${stamp}`;
      const envelope = buildEnvelope({ report, evidence: docs, runId: run.id, signingSecret: secret });
      const verified = verifyEnvelope(envelope, secret);
      expect(verified.ok).toBe(true);
      expect(verified.errors).toEqual([]);
      expect(envelope.metadata.id).toBe(run.id);
      expect(envelope.claims).toHaveLength(guarded.length);
      expect(envelope.source_manifest).toHaveLength(docs.length);
      expect(verifyEnvelope(envelope, 'wrong-secret').ok).toBe(false);
      expect(verifyEnvelope(envelope).ok).toBe(false);

      console.log(
        JSON.stringify(
          {
            live_smoke: 'ok',
            run_id: run.id,
            engine: report.engine.label,
            verdict: report.verdict,
            score: report.score,
            raw_score: report.raw_score,
            claims: audit.total_claims,
            grounded: audit.grounded_claims,
            grounding_rate: audit.grounding_rate,
            verified: audit.verified,
            fuzzy: audit.fuzzy,
            evidence_docs: docs.length,
            capped: dims.filter((d) => d.cap_applied).map((d) => `${d.key}:${d.raw_score}→${d.score}`),
            evidence_by_source: report.evidence_by_source,
            ticks,
          },
          null,
          2,
        ),
      );
    } finally {
      // Cascades to cases, runs, reports, evidence and usage events.
      if (userId) await execute(`delete from users where id = $1`, [userId]);
      await closeDb();
    }
  }, 180_000);
});
