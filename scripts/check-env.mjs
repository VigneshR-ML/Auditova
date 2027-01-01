#!/usr/bin/env node
// Prints what this deployment can actually do right now.
//
//   npm run check:env
//
// Asks the running app's /api/health first (authoritative, since it reflects
// the server's real environment). If the app is not reachable, evaluates the
// local .env files and database directly so you can check config before boot.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadEnv } from './load-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv(root);

const APP_URL = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = {
  dim: (s) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
  green: (s) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  yellow: (s) => (useColor ? `\x1b[33m${s}\x1b[0m` : s),
  red: (s) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  bold: (s) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
};

const has = (name) => Boolean((process.env[name] || '').trim());

function webProvider() {
  for (const [envKey, label] of [
    ['EXA_API_KEY', 'Exa'],
    ['TAVILY_API_KEY', 'Tavily'],
    ['BRAVE_SEARCH_API_KEY', 'Brave Search'],
    ['SERPER_API_KEY', 'Serper'],
  ]) {
    if (has(envKey)) return label;
  }
  return null;
}

function localLlm() {
  const explicit = (process.env.LLM_PROVIDER || '').trim().toLowerCase();
  const table = {
    openai: ['OPENAI_API_KEY', 'OpenAI'],
    anthropic: ['ANTHROPIC_API_KEY', 'Anthropic'],
    google: ['GOOGLE_GENERATIVE_AI_API_KEY', 'Google'],
    openrouter: ['OPENROUTER_API_KEY', 'OpenRouter'],
    groq: ['GROQ_API_KEY', 'Groq'],
  };
  if (explicit === 'ollama') {
    return has('OLLAMA_BASE_URL') ? `Ollama (${process.env.OLLAMA_BASE_URL})` : null;
  }
  const pick = explicit && table[explicit] ? [explicit] : Object.keys(table);
  for (const id of pick) {
    const [envKey, label] = table[id];
    if (has(envKey)) return `${label} · ${(process.env.LLM_MODEL || '').trim() || 'default model'}`;
  }
  return null;
}

function localCapabilities() {
  const llm = localLlm();
  return {
    source: 'local environment (app not reachable)',
    engine: llm ? { label: llm, is_rules: false } : { label: 'Rules engine · deterministic, keyless', is_rules: true },
    capabilities: {
      llm: Boolean(llm),
      web_search: webProvider(),
      reddit: has('REDDIT_CLIENT_ID') && has('REDDIT_CLIENT_SECRET'),
      billing:
        has('PADDLE_API_KEY') && has('PADDLE_WEBHOOK_SECRET') && has('PADDLE_PRICE_PRO') && has('PADDLE_PRICE_ULTRA'),
      dev_billing: process.env.ALLOW_DEV_BILLING === 'true' && process.env.NODE_ENV !== 'production',
      email: has('RESEND_API_KEY') ? 'resend' : 'outbox',
      demo_mode: process.env.DEMO_MODE === 'true',
    },
  };
}

async function pingDb() {
  const url = process.env.DATABASE_URL;
  if (!url) return { ok: false, detail: 'DATABASE_URL is not set' };
  const needsSsl =
    process.env.DATABASE_SSL === 'true' ||
    /sslmode=(require|verify-ca|verify-full)/i.test(url) ||
    /supabase\.(co|com)/i.test(url);
  const client = new pg.Client({
    connectionString: url,
    ssl: needsSsl ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'true' } : undefined,
    connectionTimeoutMillis: 5000,
  });
  try {
    await client.connect();
    const res = await client.query(
      `select (select count(*) from information_schema.tables where table_schema = 'public' and table_name in ('users','cases','audit_runs','audit_reports'))::int as tables,
              to_regclass('public.cases') is not null as has_cases`,
    );
    const row = res.rows[0] || {};
    return { ok: row.tables >= 4, detail: row.tables >= 4 ? 'connected, schema present' : `connected, but only ${row.tables}/4 core tables found — run npm run db:migrate` };
  } catch (err) {
    return { ok: false, detail: err.message };
  } finally {
    await client.end().catch(() => {});
  }
}

function line(label, value, ok) {
  const mark = ok === true ? c.green('●') : ok === false ? c.dim('○') : c.yellow('◐');
  console.log(`  ${mark} ${c.bold(label.padEnd(22))} ${value}`);
}

async function main() {
  let info = null;
  let healthDb = null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${APP_URL}/api/health`, { signal: controller.signal, cache: 'no-store' });
    clearTimeout(timer);
    if (res.ok || res.status === 503) {
      const data = await res.json();
      if (data && data.service === 'auditova') {
        info = { ...data, source: `live ${APP_URL}/api/health` };
        healthDb = Boolean(data.db === 'ok');
      }
    }
  } catch {
    // fall through to local evaluation
  }

  let dbLocal = null;
  if (!info) {
    info = localCapabilities();
    dbLocal = await pingDb();
  }
  const caps = info.capabilities || {};

  console.log('');
  console.log(c.bold('Auditova — deployment capability check'));
  console.log(c.dim(`Source: ${info.source}`));
  console.log('');

  const dbOk = info.db ? info.db === 'ok' : dbLocal?.ok;
  const dbDetail = info.db ? `database ${info.db}` : dbLocal?.detail;
  line('Database', dbDetail, dbOk);

  const engine = info.engine || {};
  line(
    'Deliberation engine',
    `${engine.label || engine.id || 'unknown'}${caps.llm ? '' : c.dim('  (set OPENAI_API_KEY / ANTHROPIC_API_KEY / … for model-written analysis)')}`,
    caps.llm ? true : null,
  );
  line(
    'Web search',
    caps.web_search
      ? caps.web_search
      : `not configured — keyless sources only${c.dim('  (EXA_API_KEY, TAVILY_API_KEY, BRAVE_SEARCH_API_KEY or SERPER_API_KEY)')}`,
    caps.web_search ? true : null,
  );
  line('Reddit', caps.reddit ? 'configured (OAuth)' : `skipped — no REDDIT_CLIENT_ID / REDDIT_CLIENT_SECRET`, caps.reddit ? true : null);
  line('Keyless sources', 'Hacker News · GitHub · Wikipedia · arXiv · Product Hunt · submitted links (SSRF-safe)', true);
  line(
    'Billing (Paddle)',
    caps.billing
      ? `configured (${process.env.PADDLE_ENV || 'sandbox'})`
      : `not configured — Free plan works; card checkout disabled${caps.dev_billing ? '; dev plan switcher ON' : ''}`,
    caps.billing ? true : null,
  );
  line('Email', caps.email === 'resend' ? 'Resend configured' : `database outbox — set RESEND_API_KEY to actually deliver mail`, caps.email === 'resend' ? true : null);
  line('Demo mode', caps.demo_mode ? `ON — demo account + /sample docket${has('DEMO_PASSWORD') ? '' : ' (default credentials)'}` : 'off', caps.demo_mode ? true : null);
  line('Google sign-in', has('GOOGLE_CLIENT_ID') && has('GOOGLE_CLIENT_SECRET') ? 'configured' : 'not configured', has('GOOGLE_CLIENT_ID') && has('GOOGLE_CLIENT_SECRET') ? true : null);
  line('Envelope signing', has('ENVELOPE_SIGNING_SECRET') ? 'HMAC-SHA256 signing ON' : 'unsigned envelopes (integrity hash still computed)', has('ENVELOPE_SIGNING_SECRET') ? true : null);
  line('Cron sweep secret', has('CRON_SECRET') ? 'set — /api/cron/sweep requires Bearer token' : c.red('missing — sweep endpoint refuses to run'), has('CRON_SECRET'));
  console.log('');

  const warnings = [];
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEV_BILLING === 'true') warnings.push('ALLOW_DEV_BILLING=true is ignored in production (by design).');
  if (process.env.NODE_ENV === 'production' && caps.demo_mode) warnings.push('DEMO_MODE=true is ON in production — the seeded demo credentials and /sample docket will be public.');
  if (process.env.NODE_ENV === 'production' && caps.email !== 'resend' && process.env.REQUIRE_EMAIL_VERIFICATION === 'true') warnings.push('REQUIRE_EMAIL_VERIFICATION=true but no RESEND_API_KEY — verification emails only go to the database outbox.');
  if (!process.env.APP_URL) warnings.push('APP_URL is not set — defaulting to http://localhost:3000 (wrong for production emails and OAuth callbacks).');
  if (!has('ENVELOPE_SIGNING_SECRET')) warnings.push('ENVELOPE_SIGNING_SECRET is empty — exported envelopes are hash-sealed but not HMAC-signed.');
  if (!has('CRON_SECRET')) warnings.push('CRON_SECRET is empty — /api/cron/sweep will refuse to run, so stale hearings are only resumed when a client polls.');
  if (warnings.length) {
    console.log(c.yellow('Notes:'));
    for (const w of warnings) console.log(`  · ${w}`);
    console.log('');
  }

  process.exit(dbOk ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
