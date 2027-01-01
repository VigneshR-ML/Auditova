# Launch checklist

This is the operator's runbook for taking Auditova from this repository to a live deployment. It lists every environment variable, what must be created in third-party dashboards, the deploy sequence, the checks to run before and after going live, and the things that were **not** verified while building.

> **Provenance disclosure.** The originally referenced repository, `https://github.com/VigneshR-ML/Auditova`, was unreachable during development (GitHub returned 404 — private or removed), so this codebase is a fresh implementation of the product brief rather than a clone. Nothing in this repository was pushed to GitHub from the build environment (the `gh` credentials there were invalid and the target repository was inaccessible).

---

## 0. What was verified locally vs. what needs your keys

**Verified in this workspace, with zero optional keys** (rules engine + keyless sources + local Postgres 17):

- `npm run typecheck`, `npm run lint` — clean.
- `npm test` — 209 tests passing across 12 suites (unit + integration against real Postgres); the 13th suite (opt-in live smoke) is skipped by default.
- `npm run test:live` (opt-in live pipeline smoke) — passed locally against keyless public sources (with a local DNS workaround; see §8).
- `npm run build` + production `next start` smoke — see §7 for the full list exercised (health, marketing pages, login, case creation, a full hearing driven to completion, report rendering, export gating, plan switch, envelope download + offline verification, CSV download, share link, cron auth, check-env).
- `npm run seed` — seeded the demo account and a real sealed `/sample` docket (LedgerLens, PIVOT 59.9, rules engine).
- `node scripts/verify-envelope.mjs` — offline verification and tamper/signature exit codes.

**Built but NOT exercised against live third-party services** (no credentials were available in the build environment; these exist as unit tests and/or mocked-HTTP integration tests only):

| Area | Code exists | What was tested | What still needs the owner |
| --- | --- | --- | --- |
| LLM deliberation (OpenAI, Anthropic, Google, OpenRouter, Groq, Ollama) | `src/lib/ai/provider.ts`, `src/lib/courtroom/llm.ts` | Provider detection, JSON call primitive, retry logic, prompt/schema wiring via typecheck + unit coverage of rules fallback | A real key, a live hearing with `engine` no longer `rules`, and a check that fabricated quotes are flagged/capped by the guard |
| Paid web search (Exa, Tavily, Brave, Serper) | `src/lib/research/adapters.ts`, `orchestrator.ts` | Adapter parsing shapes via unit tests | Live keys; confirm provider appears in `source_status` and citations |
| Reddit OAuth + optional PullPush | `src/lib/research/adapters.ts`, `orchestrator.ts` | Shape/unit tests | Live Reddit app credentials and a compliant user-agent/rate-limit check |
| GitHub authenticated search | `adapters.ts` | Unauthenticated path exercised in live smoke | `GITHUB_TOKEN` to lift rate limits |
| Resend email delivery | `src/lib/email.ts` | Outbox fallback in tests | `RESEND_API_KEY`, verified sending domain, real inbox delivery of verify/reset/completion mail |
| Google OAuth | `src/app/api/auth/google/*` | Typecheck + redirect URL construction | Google Cloud OAuth client + redirect URI + a real sign-in |
| Paddle Billing | `src/lib/billing/paddle.ts`, `sync.ts`, `/api/billing/*` | 17 integration tests with HMAC-signed webhook payloads and mocked Paddle HTTP | Sandbox and live keys, real prices, webhook destination, a real card purchase, renewal/cancel/portal |
| Hosted deployment (e.g. Vercel) + managed Postgres | `vercel.json`, `.github/workflows/ci.yml` | Local production build/server only | Your hosting account, env vars, domain, TLS, cron |

Until the corresponding keys are set, the UI, report limitations and `/api/health` state honestly that the rules engine ran or a source was skipped.

In the local production smoke, the paid export/share path was entered by granting the throwaway smoke user a Pro subscription directly in the local database, because the dev plan switcher is disabled in production by design (it is exercised through its integration tests instead). A live deployment should reach Pro only through Paddle.

---

## 1. Prerequisites

- Node.js **≥ 22.12** (CI uses Node 22).
- PostgreSQL **14+** (developed and tested on **17**), reachable from the app. Serverless options: Neon, Supabase (use the transaction pooler, port 6543, for the app; a direct connection for migrations), RDS, etc.
- A host that can run a long-lived Next.js server or serverless functions (Vercel config included), with a scheduled job hitting `/api/cron/sweep` if possible.
- Accounts/keys for whichever optional services you intend to enable (LLM, search, email, billing, OAuth).

---

## 2. Environment variable reference

Copy `.env.example` → `.env.local` for local work; set the same keys in your host's dashboard for production. Only the first block is required to boot.

### Core (required)

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | Postgres connection string. For serverless hosts use the pooled URL; migrations should use a direct URL if your provider offers one. |
| `APP_URL` | yes (prod) | Public origin, no trailing slash (e.g. `https://auditova.example`). Used in emails, OAuth callback construction, and the same-origin CSRF check. Defaults to `http://localhost:3000` if missing — wrong for production. |
| `DATABASE_SSL` | no | `true` forces TLS (also auto-enabled when the URL has `sslmode=require` or points at `supabase.co`/`supabase.com`). |
| `DATABASE_SSL_REJECT_UNAUTHORIZED` | no | Default `false` (many hosted CAs need this); set `true` if your provider's cert chain validates. |
| `DATABASE_POOL_MAX` | no | `pg` pool size per process (default 8). Keep small behind serverless/poolers. |

### Auth, demo, account

| Variable | Default | Notes |
| --- | --- | --- |
| `REQUIRE_EMAIL_VERIFICATION` | `false` (outside production) / `true` in production when `RESEND_API_KEY` is set | When true, users must verify their email before creating cases or hearings. Set explicitly to `true` in production with Resend. |
| `DEMO_MODE` | `false` | `true` exposes the seeded demo credentials on `/login` and enables the `npm run seed` demo account + `/sample` docket. **Set `false` for a real launch** (or change the credentials before seeding). |
| `DEMO_EMAIL` | `demo@auditova.app` | Demo account email (only when `DEMO_MODE=true`). |
| `DEMO_PASSWORD` | `demo-auditova-2026` | Demo account password; change it before exposing demo mode publicly. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | empty | Optional Google OAuth. Hidden on `/login` when unset. |

### AI deliberation (optional)

| Variable | Notes |
| --- | --- |
| `LLM_PROVIDER` | One of `openai`, `anthropic`, `google`, `openrouter`, `groq`, `ollama`. Empty = first configured provider wins. No provider = transparent rules engine. |
| `LLM_MODEL` | Model name; leave empty for the provider's default. |
| `OPENAI_API_KEY` | OpenAI. Optional `OPENAI_BASE_URL` for an OpenAI-compatible gateway. |
| `ANTHROPIC_API_KEY` | Anthropic (Messages API). |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Google Gemini. |
| `OPENROUTER_API_KEY` | OpenRouter. |
| `GROQ_API_KEY` | Groq. |
| `OLLAMA_BASE_URL` | Default `http://127.0.0.1:11434`; select Ollama by setting `LLM_PROVIDER=ollama`. Needs network reachability from the host. |

### Research sources (optional; keyless sources always run)

| Variable | Notes |
| --- | --- |
| `WEB_SEARCH_PROVIDER` | `exa` (primary), `tavily`, `brave`, `serper`. Empty = first configured wins. |
| `EXA_API_KEY` / `TAVILY_API_KEY` / `BRAVE_SEARCH_API_KEY` / `SERPER_API_KEY` | Paid web-search adapters. |
| `GITHUB_TOKEN` | Lifts GitHub search rate limits (10 → 30 req/min). |
| `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET` | Reddit OAuth script app. Without them Reddit is skipped and reported as skipped. |
| `PULLPUSH_ENABLED` | `false` by default. `true` enables the best-effort PullPush archive fallback (no credentials). Review its terms before enabling in production. |
| `RESEARCH_TIMEOUT_MS` | Per-request research timeout, default `12000`. |

Keyless sources needing no configuration: Hacker News (Algolia), GitHub public search, Wikipedia, arXiv, Product Hunt Atom feed, user-submitted links (SSRF-safe fetcher).

### Email (optional)

| Variable | Notes |
| --- | --- |
| `RESEND_API_KEY` | When set, transactional mail (welcome, verification, password reset, hearing complete, account deleted) is sent via Resend. When unset, mail is written to the `email_outbox` table (useful in dev; users get no real mail). |
| `EMAIL_FROM` | e.g. `Auditova <notifications@yourdomain.com>` on a domain verified in Resend. |

### Billing — Paddle Billing (optional)

| Variable | Notes |
| --- | --- |
| `PADDLE_API_KEY` | Paddle API key (sandbox or production). Checkout/portal/webhook are disabled without it. |
| `PADDLE_WEBHOOK_SECRET` | Webhook destination secret (`pdl_ntfset_…`) used to verify `Paddle-Signature`. |
| `PADDLE_ENV` | `sandbox` (default) or `production`. Switches API and checkout base URLs. |
| `PADDLE_PRICE_PRO` / `PADDLE_PRICE_ULTRA` | Recurring price IDs for the $29/mo Pro and $99/mo Ultra plans (create them in Paddle). |
| `NEXT_PUBLIC_PRICE_PRO` / `NEXT_PUBLIC_PRICE_ULTRA` | Display-only monthly USD numbers on the marketing site (defaults 29 / 99). Inlined at build time; changing them requires a rebuild. |
| `ALLOW_DEV_BILLING` | `false`. Local/staging only (`true` + `NODE_ENV !== 'production'`) exposes the no-payment plan switcher; production rejects it with 404 even if set. Never enable in production. |

### Ops

| Variable | Notes |
| --- | --- |
| `CRON_SECRET` | Random secret. Protects `/api/cron/sweep` (`Authorization: Bearer <secret>` or `x-cron-secret`). Without it the endpoint returns 503 and stale hearings are only advanced by polling clients. |
| `ENVELOPE_SIGNING_SECRET` | Strong random secret (e.g. `openssl rand -hex 32`). HMAC-SHA256-signs exported Evidence Envelopes. Without it exports are integrity-hashed but unsigned. Keep it stable: rotating invalidates verification of earlier signed exports. |

Generate secrets with `openssl rand -hex 32` (or your secret manager).

---

## 3. Third-party setup

### 3.1 Database

1. Create a Postgres database and note both a direct URL (for migrations) and, if applicable, the pooled URL (for the app).
2. From your machine/CI with the direct URL exported as `DATABASE_URL`:
   ```bash
   npm run db:migrate
   ```
   This applies `db/migrations/0001_init.sql` and `0002_case_archive.sql` in order and records them in `schema_migrations`. Forward-only; `--reset` drops the schema and is for disposable databases only.
3. Confirm connectivity: `npm run check:env` (see §6).

### 3.2 Envelope signing and cron secret

```bash
openssl rand -hex 32   # ENVELOPE_SIGNING_SECRET
openssl rand -hex 32   # CRON_SECRET
```

Store them in your host's secret store. Share the signing secret **only** with recipients who should be able to verify signed exports; they can run `node scripts/verify-envelope.mjs export.json --secret "$SECRET"` (or set `ENVELOPE_SIGNING_SECRET` in their environment). Unsigned verification needs no secret at all.

### 3.3 Email (Resend)

1. Create a Resend account, verify your sending domain, create an API key.
2. Set `RESEND_API_KEY`, `EMAIL_FROM` (on the verified domain), `REQUIRE_EMAIL_VERIFICATION=true`.
3. Smoke: sign up a fresh account and confirm the verification email arrives and `/verify` activates the account; request a password reset.

Without Resend, verification/reset links are only written to `email_outbox` — production users would be locked out if `REQUIRE_EMAIL_VERIFICATION=true`. Leave it false for closed staging, or keep Resend configured.

### 3.4 Google OAuth (optional)

1. Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web application).
2. Authorized redirect URI: `${APP_URL}/api/auth/google/callback` (exact match, e.g. `https://auditova.example/api/auth/google/callback`; locally `http://localhost:3000/api/auth/google/callback`).
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. The Google button appears on `/login` and `/signup` automatically.
4. Smoke: complete a Google sign-in; confirm a user row with `google_sub` and a session cookie.

### 3.5 LLM provider (recommended for full experience)

Pick one and set `LLM_PROVIDER` + its key (and optional `LLM_MODEL`):

- OpenAI (`openai`), Anthropic (`anthropic`), Google Gemini (`google`), OpenRouter (`openrouter`), Groq (`groq`), Ollama (`ollama`, set `OLLAMA_BASE_URL`).
- After deploy, run a hearing end-to-end and confirm the report's engine label is no longer the rules engine, that no stage silently fell back to rules (check limitations), and that the Citation-Faithfulness Guard flags injected/fabricated quotes.
- If a provider errors/limits, stages fall back to the rules engine; reports disclose the engine that actually produced them.

### 3.6 Research providers (optional)

- Web search: set one of `EXA_API_KEY` (primary), `TAVILY_API_KEY`, `BRAVE_SEARCH_API_KEY`, `SERPER_API_KEY`; optionally pin with `WEB_SEARCH_PROVIDER`.
- GitHub: set `GITHUB_TOKEN` for higher search limits.
- Reddit: create a script app at <https://www.reddit.com/prefs/apps>, set `REDDIT_CLIENT_ID`/`REDDIT_CLIENT_SECRET`. Check Reddit's API terms and rate limits for your use.
- PullPush remains off unless you explicitly set `PULLPUSH_ENABLED=true` and accept its reliability/terms.

### 3.7 Paddle Billing

1. Start in **sandbox** (`PADDLE_ENV=sandbox`), then repeat for production.
2. Catalog → Products: create **Pro** and **Ultra** products with recurring monthly prices ($29 and $99). Copy each **price ID** (`pri_…`) into `PADDLE_PRICE_PRO` / `PADDLE_PRICE_ULTRA`.
3. Developer tools → Authentication → create an API key → `PADDLE_API_KEY`.
4. Developer tools → Notifications (webhooks) → add destination URL `${APP_URL}/api/billing/webhook`, set a webhook secret → `PADDLE_WEBHOOK_SECRET`.
   - Subscribe to subscription and transaction events: at minimum `subscription.activated`, `subscription.updated`, `subscription.canceled`; recommended also `subscription.past_due`, `subscription.paused`, `subscription.resumed`, `subscription.created`, `subscription.trialing`, and `transaction.completed` (transaction events are stored for audit only — entitlements come from `subscription.*` events only).
   - The handler verifies `Paddle-Signature` (HMAC-SHA256 of `ts:rawBody`, 5-minute tolerance, constant-time compare), records `type:event_id` in `webhook_events` before processing, and returns `duplicate: true` on replays. Unrecognised event types are acknowledged and recorded as ignored.
5. Test in sandbox: sign in, open `/app/billing`, click Pro/Ultra → Paddle checkout → complete a sandbox purchase with a test card; confirm `subscriptions` shows the plan/status/price/period, `/app` quota shows Pro/Ultra limits, export/share unlock, and the customer portal opens. Then cancel at period end in the portal and confirm access continues until the period ends and drops to Free after it. Test a failed/abandoned payment if possible (`past_due` retains access while Paddle retries).
6. Only switch `PADDLE_ENV=production` and live keys after sandbox passes. Keep `ALLOW_DEV_BILLING` off.

---

## 4. Deploy

### Vercel (config included)

`vercel.json` registers a cron: `GET /api/cron/sweep` every 5 minutes.

1. Import the repository in Vercel (or run `vercel`). Framework preset: Next.js. Node 22.
2. Set all environment variables from §2 in Production (and Preview/Development as appropriate). At minimum: `DATABASE_URL`, `APP_URL`, `CRON_SECRET`, `ENVELOPE_SIGNING_SECRET`; plus `RESEND_API_KEY`/`EMAIL_FROM`/`REQUIRE_EMAIL_VERIFICATION` or verification off; Paddle keys if selling; LLM/search keys for the full experience.
3. Run migrations against the production database **before** the first deploy (or immediately after, before traffic): `DATABASE_URL=<direct-url> npm run db:migrate`.
4. Deploy. When `CRON_SECRET` is set as a Vercel env var, Vercel Cron calls include `Authorization: Bearer $CRON_SECRET`, which the route accepts.
   - **Plan limit:** Vercel Hobby cron jobs can only run once a day; a `*/5 * * * *` schedule needs Pro (or adjust `vercel.json` to your plan's frequency and rely on polling clients plus daily sweeps). The route's `maxDuration = 60` may be clamped by plan limits.
5. Optional: seed the public sample docket (needs `DEMO_MODE=true` at seed time and outbound network): `DATABASE_URL=<prod> DEMO_MODE=true npm run seed`. For a real launch, decide deliberately whether `/sample` stays; if `DEMO_MODE=false` the page renders a neutral "not generated" state. Do **not** leave default demo credentials active on a production deployment that enables `DEMO_MODE=true` — change `DEMO_PASSWORD` (or set `DEMO_MODE=false`) and re-seed or delete the demo account.

### Any other Node host

- Build: `npm ci && npm run build`; start: `npm run start` (binds `PORT`, default 3000). Run behind TLS.
- Provide a Postgres database and run `npm run db:migrate` on release.
- Schedule a `POST`/`GET /api/cron/sweep` with `Authorization: Bearer $CRON_SECRET` every few minutes.
- Ensure the host allows outbound HTTPS to the keyless sources (Hacker News, GitHub, Wikipedia, arXiv, Product Hunt, user-submitted URLs) and any configured providers.

### CI

`.github/workflows/ci.yml` runs on push/PR to `main`: Postgres 17 service, Node 22, `npm ci`, migrate `auditova_test`, typecheck, lint, `npm test` (offline), `npm run build`.

---

## 5. Security, privacy & legal review before launch

- [ ] `DEMO_MODE=false` (or demo password changed and intended to be public) in production.
- [ ] `ALLOW_DEV_BILLING` unset/false in production (the endpoint also self-disables when `NODE_ENV=production`).
- [ ] `APP_URL` is the real https origin; cookies are `Secure` in production; HSTS header present.
- [ ] `CRON_SECRET` and `ENVELOPE_SIGNING_SECRET` are strong, stored in a secret manager, and not committed. `.env.local` and `.env*` are gitignored.
- [ ] Database uses TLS; backups/PITR enabled; least-privilege DB role; direct migration URL not exposed to the app runtime.
- [ ] Rotate any keys that were ever pasted into shared logs/chats.
- [ ] Run `npm audit` and patch critical/high findings (dependency versions were current at build time; re-check at launch).
- [ ] Verify `/api/health` does not reveal secrets (it reports capability booleans/labels only).
- [ ] Verify non-owner access to `/api/cases/:id`, `/api/runs/:id*` returns 404; share links only resolve when enabled and sealed.
- [ ] Rate limits are Postgres-backed; confirm login/signup/forgot/reset limits behave behind your proxy (client IP uses `x-forwarded-for` first hop — make sure your proxy overwrites it).
- [ ] Email deliverability: SPF/DKIM/DMARC on the sending domain; test verify/reset/complete mail.
- [ ] Have counsel review `src/app/privacy/page.tsx` and `src/app/terms/page.tsx` — they are plain-language **templates**, not legal advice. Add your legal entity, jurisdiction, contact, subprocessors (hosting, Paddle, Resend, LLM/search providers), retention, and international-transfer terms.
- [ ] Cookie/consent: the app sets one first-party auth cookie (`auditova_session`) and an OAuth state cookie; no analytics or ad trackers are bundled. Confirm this matches your privacy notice and applicable law.
- [ ] Data processing: account deletion is a hard delete (cascades cases, runs, reports, evidence, usage, product events) and is blocked while an active Paddle subscription exists; account export returns a JSON archive. Confirm this satisfies GDPR/CCPA access & erasure requests you receive.
- [ ] Web research sources are third-party content; reports explicitly say sources are claims by their authors and that the guard verifies quotes, not truth. Keep those disclosures intact.
- [ ] Accessibility & content review of marketing/legal pages by a human before launch.

---

## 6. Post-deploy smoke checklist

Run these against the live URL (`https://…`) in a fresh incognito window unless noted.

1. **Capabilities:** `npm run check:env` (with `APP_URL` pointing at production) — should print live `/api/health` capabilities and exit 0. Or `curl -s $APP_URL/api/health | jq`. Confirm engine label, web search, Reddit, billing, email, demo mode match what you configured.
2. **Marketing surfaces:** `/`, `/pricing`, `/how-it-works`, `/sample` (expected content or neutral empty state), `/privacy`, `/terms` load with no console/CSP errors.
3. **Auth:** sign up a fresh email → verification flow (if enabled) → login → `/app`. Test wrong-password error, logout. If Google OAuth configured, test it. If Resend configured, confirm the emails arrived.
4. **Cases & hearing (Free):** create a case with a real idea → start hearing → watch progressive steps complete → report renders (scorecard, exhibits, debate, citation audit, judge ruling). Confirm engine label and any limitations honestly reflect rules vs. LLM and skipped sources.
5. **Quota & gating:** as Free, attempt export → 402 upgrade prompt; attempt share → 402; confirm 3-audit monthly limit and 2-active-case limit behave (use a throwaway account, not your main one).
6. **Billing (sandbox or live):** as a test user, open `/app/billing`, upgrade to Pro via Paddle checkout (real test card in sandbox; refund/ignore in live) → webhook fires → quota flips to Pro. Confirm `/api/billing/portal` opens the Paddle portal. Cancel at period end → access persists until period end.
7. **Exports as Pro/Ultra:** download Evidence Envelope JSON → verify offline with `node scripts/verify-envelope.mjs envelope.json` (add `--secret "$ENVELOPE_SIGNING_SECRET"` if signing is on; expect exit 0 and `VERIFIED`). Tamper a claim and confirm exit 1. Download CSV and open in a spreadsheet: BOM, rows, and formula neutralisation intact.
8. **Share link:** enable sharing on a sealed Pro report → open `/share/<token>` in a private window → readable without auth; disable → link no longer resolves.
9. **Cron:** `curl -i -H "Authorization: Bearer $CRON_SECRET" $APP_URL/api/cron/sweep` → 200 `{ ok: true, … }`; without the header → 401; confirm your scheduler invokes it.
10. **Account:** export account data (`/api/account/export`), then on a throwaway account test deletion (blocked if active Paddle subscription; succeeds with password otherwise).
11. **Headers:** `curl -sI $APP_URL` shows CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, COOP, HSTS; `/api/health` shows `cache-control: no-store`.
12. **Live provider checks (if keys set):** run one hearing with an LLM key and one with a paid web-search key; confirm the report's engine/limitations and `source_status` show them as used, not skipped.

Local (pre-deploy) versions of most of the above were run with curl against a production `next start` server; see §7 for the exact local results.

---

## 7. Local verification record (this build)

Performed on macOS with local Postgres 17 at `127.0.0.1:5432` (role `soorya`), rules engine, keyless sources only, `DEMO_MODE=true`, `ALLOW_DEV_BILLING=true`, no signing secret in `.env.local`:

- `npx tsc --noEmit` — clean.
- `npm run lint` — 0 errors, 0 warnings.
- `npm test` — **12 test files passed, 1 skipped; 209 tests passed, 1 skipped** (live smoke is opt-in). Integration suites use `auditova_test` and real Postgres.
- `LIVE_SMOKE=1 npx vitest run tests/live-smoke.test.ts` — passed against keyless public sources (a local DNS workaround was required because the build machine's network DNS was broken; this is not required in normal CI).
- `npm run seed` — created demo account `demo@auditova.app`, case `LedgerLens`, sealed report (PIVOT 59.9) with share token for `/sample`.
- `npm run build` and production `next start` smoke: `/api/health`; marketing pages `/`, `/pricing`, `/how-it-works`, `/sample`, `/privacy`, `/terms`, `/login`, `/signup`; seeded `/share/<token>`; demo login + `/app`; fresh signup + `/app`; case creation; full hearing driven to completion via `/tick` polling (PIVOT 57.3, grounding 0.929, 62/62 citations verified, 20 evidence docs); authed case/run/billing/settings pages; Free export and share-enable both `402 UPGRADE_REQUIRED`. For the paid path the smoke user's subscription was set to Pro directly in the local database (the dev plan switcher correctly returns 404 under `NODE_ENV=production`; the switcher itself is covered by integration tests): Envelope JSON + CSV downloads, offline verifier (valid → exit 0; tampered → exit 1), share enable/disable/re-enable with a stable token and 200→404→200 public page, cron auth (401 without/with wrong secret, 200 with `Authorization: Bearer $CRON_SECRET` on GET and POST), `node scripts/check-env.mjs` in server mode. A second production start with `ENVELOPE_SIGNING_SECRET` set confirmed signed exports: `metadata.signature` present, verifier with no secret → `unverified` (failed), right secret → `valid` (exit 0), wrong secret → `invalid` (exit 1), and tamper + re-sealed integrity hash → `invalid` (exit 1).

What was **not** verified: any live LLM call, any paid search provider, Reddit OAuth, authenticated GitHub search limits, Resend delivery, Google OAuth exchange, real Paddle checkout/webhook/portal, or a hosted deployment. See §0.

---

## 8. Known gaps and operational notes

- **Original repository inaccessible** — this is a clean-room implementation of the brief, not a port of existing Auditova code. If the original repo becomes available, compare feature-by-feature rather than assuming parity.
- **No background worker.** Hearings progress when the client polls `/api/runs/:id/tick` (the hearing page does this) or when `/api/cron/sweep` runs. If a browser closes, the run resumes on the next visit or cron sweep (fresh stale runs are resumed; runs older than 2 hours without a live lease are timed out and refunded). Configure the cron and its plan frequency accordingly.
- **Serverless connection limits.** `pg` pools are per instance (`DATABASE_POOL_MAX`, default 8). On serverless platforms use the provider's transaction pooler URL and keep the pool small to avoid connection exhaustion.
- **Email without Resend is an outbox.** Password resets and verification require Resend in production.
- **Cron frequency on Vercel Hobby** is once per day; adjust `vercel.json` or upgrade.
- **Envelope limitations** (see [EVIDENCE-ENVELOPE.md](EVIDENCE-ENVELOPE.md)): unsigned envelopes can be re-sealed; metadata fields are outside the integrity hash; verification proves internal consistency and (with a secret) origin, not source truth.
- **CSV is not signed.** Verify the JSON envelope.
- **Rules engine quality.** With no LLM key the report is produced by transparent heuristics over retrieved keyless evidence; scores reflect that evidence volume and source coverage, and dimensions with no verified citation are capped at 30. Reports disclose this.
- **Source fragility.** Keyless sources depend on public endpoints (HN Algolia, GitHub search, Wikipedia, arXiv, Product Hunt Atom, user links). Outages are reported per-source as errors in `source_status` and limitations, not hidden. Some searches may return nothing for niche ideas; hearings can still complete with capped dimensions and a KILL/PIVOT-leaning score.
- **Social/community coverage** is limited to Hacker News without Reddit credentials; Product Hunt is Atom-feed based.
- **Single-user accounts.** There are no teams, seats, organizations, or role-based access.
- **No admin console.** Plan changes are via Paddle or (non-production) the dev switcher; operations are via SQL/logs/host tooling.
- **No error-tracking integration** (e.g. Sentry) is wired; server errors log to stdout (`console.error('[api] unhandled error:', …)`).
- **No invoice/receipt UI.** Billing history lives in the Paddle customer portal.
- **Paddle's customer portal** must be configured in Paddle (payment methods, cancellation, etc.) for `/api/billing/portal` to be useful.
- **Legal pages are templates.** Have counsel review before charging users.
- **Git/remote.** This workspace has no remote configured; initialize/push to your own repository. GitHub Actions CI assumes the repo is hosted on GitHub.
- **DNS note for this machine only.** The build machine's network required a local DNS hook for outbound Node requests (`--require /Users/soorya/.dns-fix.cjs` / `LOCAL_DNS_FIX=…`). Do not ship that; normal networks/CI need nothing of the sort.
