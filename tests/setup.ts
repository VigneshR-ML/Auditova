// Test environment. Uses a dedicated Postgres database and never requires any
// optional API keys — the rules engine + keyless research path is the default.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Optional local network hook (e.g. a custom DNS resolver) for integration tests
// that reach keyless public sources. Never required in normal CI.
if (process.env.LOCAL_DNS_FIX) {
  try {
    createRequire(import.meta.url)(process.env.LOCAL_DNS_FIX);
  } catch (err) {
    console.warn('[tests] LOCAL_DNS_FIX failed to load:', err);
  }
}

const root = path.resolve(__dirname, '..');
const envFile = path.join(root, '.env.local');
if (fs.existsSync(envFile)) {
  // Capture non-DB defaults from .env.local (e.g. CRON_SECRET) without overriding test DB.
  for (const raw of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1]!;
    let value = m[2]!;
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (key === 'DATABASE_URL') continue;
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

process.env.DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL_TEST ||
  'postgres://soorya@127.0.0.1:5432/auditova_test';
process.env.APP_URL = 'http://localhost:3000';
(process.env as Record<string, string | undefined>).NODE_ENV = process.env.NODE_ENV || 'test';
process.env.DEMO_MODE = 'true';
process.env.DEMO_EMAIL = 'demo@auditova.app';
process.env.DEMO_PASSWORD = 'demo-auditova-2026';
process.env.REQUIRE_EMAIL_VERIFICATION = 'false';
process.env.ALLOW_DEV_BILLING = 'true';
process.env.CRON_SECRET = process.env.CRON_SECRET || 'test-cron-secret';
process.env.RESEARCH_TIMEOUT_MS = '4000';
// Make sure no ambient key silently switches on paid providers during unit tests.
for (const key of [
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'OPENROUTER_API_KEY',
  'GROQ_API_KEY',
  'LLM_PROVIDER',
  'EXA_API_KEY',
  'TAVILY_API_KEY',
  'BRAVE_SEARCH_API_KEY',
  'SERPER_API_KEY',
  'FIRECRAWL_API_KEY',
  'REDDIT_CLIENT_ID',
  'REDDIT_CLIENT_SECRET',
  'PULLPUSH_ENABLED',
  'RESEND_API_KEY',
  'PADDLE_API_KEY',
  'PADDLE_WEBHOOK_SECRET',
  'PADDLE_PRICE_PRO',
  'PADDLE_PRICE_ULTRA',
  'GITHUB_TOKEN',
]) {
  delete process.env[key];
}
