#!/usr/bin/env tsx
// Seeds the demo account and generates the public /sample docket by running a
// real hearing through the production pipeline (rules engine + keyless public
// sources, or whatever the environment is configured with).
//
//   npm run seed            idempotent — reuses an existing sealed sample
//   npm run seed -- --fresh re-runs the sample hearing from scratch
//
// Requires DEMO_MODE=true and a migrated database. Does not require the web
// server to be running.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ── Load .env.local / .env without overriding variables already set ──────────
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const file of ['.env.local', '.env']) {
  const p = path.join(root, file);
  if (!fs.existsSync(p)) continue;
  for (const rawLine of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1]!;
    let value = m[2]!;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
// The seed is a CLI, not the Next.js server — don't let dev-only guards trip.
if (!process.env.NODE_ENV) Object.assign(process.env, { NODE_ENV: 'development' });

const args = new Set(process.argv.slice(2));
const fresh = args.has('--fresh');

const SAMPLE_CASE = {
  title: 'LedgerLens',
  one_liner: 'Automated bookkeeping reconciliation for independent dental clinics',
  description:
    'Independent dental clinics reconcile insurance payments and clinic ledgers by hand in spreadsheets, which takes days each month and leads to missed payments and expensive accounting fixes. LedgerLens connects to practice-management and bank feeds, reconciles claims and payments automatically, and flags shortfalls before month-end close.',
  customer: 'Independent dental clinic owners and office managers',
  business_model: 'B2B SaaS subscription',
  price_point: '$299/month per clinic',
  stage: 'Idea',
  geography: 'United States and United Kingdom',
  founder_advantage:
    'I managed my family dental clinic for six years and built its billing stack; I know 40 clinic owners personally.',
  links: [] as string[],
  notes: '',
};

async function main() {
  const { demoCredentials } = await import('@/lib/env');
  const creds = demoCredentials();
  if (!creds) {
    console.error('✗ DEMO_MODE is not enabled. Set DEMO_MODE=true in .env.local to seed the demo docket.');
    process.exit(1);
  }

  const { closeDb, execute, queryOne } = await import('@/lib/db');
  const { hashPassword } = await import('@/lib/auth/password');
  const { createCase } = await import('@/lib/case-service');
  const { advanceRun, createAuditRun } = await import('@/lib/pipeline/runner');
  const { randomToken } = await import('@/lib/utils/crypto');

  // Fail early with a useful message if migrations have not been run.
  const table = await queryOne<{ t: string | null }>(
    `select to_regclass('public.cases')::text as t`,
  );
  if (!table?.t) {
    console.error('✗ Tables are missing. Run `npm run db:migrate` first.');
    await closeDb();
    process.exit(1);
  }

  console.log(`→ Seeding demo docket for ${creds.email}`);

  // ── 1. Demo account ────────────────────────────────────────────────────────
  const passwordHash = await hashPassword(creds.password);
  const userRow = await queryOne<{ id: string }>(
    `insert into users (email, name, password_hash, email_verified_at)
     values ($1, 'Demo Counsel', $2, now())
     on conflict (lower(email)) do update
       set password_hash = excluded.password_hash,
           email_verified_at = coalesce(users.email_verified_at, now())
     returning id`,
    [creds.email, passwordHash],
  );
  const userId = userRow!.id;
  console.log('✓ Demo account ready (password synced to DEMO_PASSWORD, email verified)');

  if (fresh) {
    // Cascades to audit_runs, audit_reports, evidence_documents.
    await execute(`delete from cases where user_id = $1`, [userId]);
    await execute(`delete from usage_events where user_id = $1`, [userId]);
    await execute(`delete from subscriptions where user_id = $1 and plan = 'free'`, [userId]);
    console.log('· Cleared previous demo cases, hearings and usage (--fresh)');
  }

  // ── 2. Reuse an existing sealed sample unless --fresh ─────────────────────
  const existing = await queryOne<{
    id: string;
    verdict: string;
    score: string;
    share_token: string | null;
    share_enabled: boolean;
  }>(
    `select r.id, rep.verdict, rep.score::text as score, r.share_token, r.share_enabled
       from audit_runs r
       join audit_reports rep on rep.run_id = r.id
      where r.user_id = $1 and r.status = 'completed'
      order by r.completed_at desc nulls last
      limit 1`,
    [userId],
  );

  if (existing) {
    if (!existing.share_enabled || !existing.share_token) {
      const token = existing.share_token ?? randomToken(18);
      await execute(`update audit_runs set share_enabled = true, share_token = $2 where id = $1`, [existing.id, token]);
      existing.share_token = token;
    }
    console.log('✓ A sealed sample hearing already exists — reusing it (pass --fresh to regenerate).');
    console.log(`  Verdict : ${existing.verdict} (${existing.score}/100)`);
    console.log(`  Sample  : ${process.env.APP_URL || 'http://localhost:3000'}/sample`);
    console.log(`  Share   : ${process.env.APP_URL || 'http://localhost:3000'}/share/${existing.share_token}`);
    console.log(`  Sign in : ${creds.email} / ${creds.password}`);
    await closeDb();
    return;
  }

  // ── 3. Temporarily grant Ultra so the sample gets full depth (3 rounds) ───
  const priorSub = await queryOne<{ plan: string; status: string }>(
    `select plan, status from subscriptions where user_id = $1`,
    [userId],
  );
  const tempUpgrade = !(priorSub && (priorSub.plan === 'ultra' || priorSub.plan === 'pro') && ['active', 'trialing'].includes(priorSub.status));
  if (tempUpgrade) {
    await execute(
      `insert into subscriptions (user_id, plan, status, billing_provider)
       values ($1, 'ultra', 'active', 'seed')
       on conflict (user_id) do update set plan = 'ultra', status = 'active', billing_provider = 'seed'`,
      [userId],
    );
    console.log('· Granted temporary Ultra depth for the sample hearing (removed afterwards)');
  }

  const restoreSubscription = async () => {
    if (!tempUpgrade) return;
    if (priorSub) {
      await execute(`update subscriptions set plan = $2, status = $3, billing_provider = null where user_id = $1`, [
        userId,
        priorSub.plan,
        priorSub.status,
      ]);
    } else {
      await execute(`delete from subscriptions where user_id = $1 and billing_provider = 'seed'`, [userId]);
    }
  };

  try {
    // ── 4. Create the case + open the hearing ───────────────────────────────
    const c = await createCase(userId, SAMPLE_CASE);
    console.log(`✓ Case filed: ${c.title} (${c.id})`);

    const run = await createAuditRun(userId, c.id);
    console.log(`→ Hearing ${run.id} opened (v${run.version}, plan ${run.plan}, engine ${run.engine_label})`);

    let latest = run;
    const startedAt = Date.now();
    for (let i = 0; i < 60; i++) {
      const next = await advanceRun(run.id, { maxSteps: 1 });
      if (!next) break;
      latest = next;
      const stepKey = latest.steps[latest.step_index]?.key ?? 'finalizing';
      console.log(`  · [${String(latest.step_index).padStart(2, '0')}/${latest.steps.length}] ${latest.progress}% — next: ${stepKey}`);
      if (['completed', 'failed', 'cancelled'].includes(latest.status)) break;
    }
    const secs = ((Date.now() - startedAt) / 1000).toFixed(1);

    if (latest.status !== 'completed') {
      const detail = latest.error ? ` — ${latest.error}` : '';
      console.error(`✗ Hearing ended with status "${latest.status}" after ${secs}s${detail}`);
      console.error('  Check network access and source availability, then re-run `npm run seed -- --fresh`.');
      process.exitCode = 1;
      return;
    }

    // ── 5. Publish the sample: share link on, read report summary ──────────
    const token = latest.share_token ?? randomToken(18);
    await execute(`update audit_runs set share_enabled = true, share_token = $2 where id = $1`, [latest.id, token]);

    const summary = await queryOne<{ verdict: string; score: string; raw_score: string; grounding_rate: string; evidence_count: number }>(
      `select verdict, score::text as score, raw_score::text as raw_score, grounding_rate::text as grounding_rate, evidence_count
         from audit_reports where run_id = $1`,
      [latest.id],
    );
    const reportRow = await queryOne<{ report: Record<string, any> }>(`select report from audit_reports where run_id = $1`, [latest.id]);
    const report = reportRow?.report ?? {};
    const sourcesOk = (report.sources_queried ?? []).filter((s: any) => s.status === 'ok');
    const dims = report.scoring?.dimensions ?? [];
    const capped = dims.filter((d: any) => d.cap_applied).length;

    const base = process.env.APP_URL || 'http://localhost:3000';
    console.log(`\n✓ Sample docket sealed in ${secs}s`);
    console.log(`  Verdict      : ${summary?.verdict} — ${summary?.score}/100 (raw ${summary?.raw_score})`);
    console.log(`  Evidence     : ${summary?.evidence_count ?? 0} documents kept from ${sourcesOk.length} working sources`);
    console.log(`  Dimensions   : ${dims.length} scored, ${capped} capped at 30 for missing external evidence`);
    console.log(`  Grounding    : ${Math.round(Number(summary?.grounding_rate ?? 0) * 100)}%`);
    console.log(`  Sample page  : ${base}/sample`);
    console.log(`  Share link   : ${base}/share/${token}`);
    console.log(`  Demo sign-in : ${creds.email} / ${creds.password}`);
  } finally {
    await restoreSubscription();
    await closeDb();
  }
}

main().catch((err) => {
  console.error('✗ Seed failed:', err);
  process.exitCode = 1;
});
