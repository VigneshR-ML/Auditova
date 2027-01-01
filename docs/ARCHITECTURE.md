# Architecture

Auditova is a single Next.js 16 (App Router) application backed by PostgreSQL. There are no separate worker processes, queues or vector databases: a "hearing" is a resumable state machine whose state lives in `audit_runs.state` and whose steps are advanced by the browser polling the tick endpoint (plus a cron sweep for stragglers).

## Stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16.5.3 (App Router, React 19.3.1, TypeScript 5.9 strict) |
| Styling | Tailwind CSS v4 with `@theme` design tokens in `src/app/globals.css` |
| Fonts / icons | `@fontsource-variable/fraunces`, `@fontsource-variable/instrument-sans`, `@fontsource/ibm-plex-mono`; `lucide-react` |
| Database | PostgreSQL via `pg` (no ORM); forward-only SQL migrations in `db/migrations/` |
| Validation | Zod 4 request schemas in `src/lib/schemas.ts` |
| AI | Custom server-side fetch client for 6 providers + deterministic rules-engine fallback (`src/lib/ai`, `src/lib/courtroom`) |
| Billing | Paddle Billing API v2 via server-side fetch (`src/lib/billing`) |
| Email | Resend HTTP API when configured, otherwise a database outbox (`src/lib/email.ts`) |
| Tests | Vitest 5 (unit + integration against real Postgres; opt-in live smoke) |

## Directory map

```
src/
  app/
    (marketing)           /, /pricing, /how-it-works, /sample, /privacy, /terms
    (auth pages)          /login, /signup, /forgot, /reset, /verify
    app/                  authenticated app: dashboard, cases, hearings, billing, settings
    share/[token]/        public read-only report
    api/                  route handlers (see API surface)
    globals.css           design tokens + component classes
  components/
    app/                  AppShell, CaseForm, HearingProgress, ReportActions, BillingActions, SettingsClient…
    report/               ReportView + section renderers (scorecard, exhibits, debate, guard audit, ruling)
    auth/                 auth shells and forms
  lib/
    ai/provider.ts        LLM provider detection + JSON call primitive with retries
    auth/                 scrypt passwords, DB-backed sessions, route guards
    billing/              Paddle client, signature verification, subscription sync, dev plan switcher
    courtroom/
      rules.ts            deterministic intake, exhibits, dimensions, debate, ruling
      llm.ts              LLM prompts/schemas for each courtroom stage
      scoring.ts          14-dimension rubric, weights, caps, verdict bands, confidence
      verify.ts           Citation-Faithfulness Guard + citation audit aggregation
      envelope.ts         Evidence Envelope build/verify/CSV
    pipeline/
      steps.ts            per-plan step plan (11 / 12 / 13 steps)
      runner.ts           createAuditRun, advanceRun state machine, cancel, sweep, refunds
    research/
      adapters.ts         HN, GitHub, Wikipedia, arXiv, Product Hunt, Reddit, PullPush, web search, URL fetcher
      orchestrator.ts     plan execution, source status tracking, budgets
      relevance.ts        transparent relevance scoring + MIN_DOC_RELEVANCE filter
    utils/                crypto (sha256, HMAC, safeEqual, randomToken), text (normalise/quotes/similarity/CSV), url (SSRF-safe)
    account.ts            signup/login/verify/reset/password/export/delete
    case-service.ts       case CRUD, archive lifecycle, plan filing limits
    run-service.ts        run payload, entitlements, background scheduling, completion email claim
    usage.ts              effective plan, quota snapshot, usage period, charge + idempotent refund
    repo.ts               row mappers + shared reads (runs, reports, evidence, shared links, sample docket)
    ratelimit.ts          Postgres fixed-window limiter
    http.ts               JSON responses, uniform error envelope, CSRF same-origin check, body parsing
    plans.ts              plan limits table
    env.ts                lazily evaluated environment helpers
db/migrations/            0001_init.sql, 0002_case_archive.sql
scripts/                  migrate.mjs, seed-demo.ts, verify-envelope.mjs, check-env.mjs, load-env.mjs
tests/                    unit/, integration/, live-smoke.test.ts
```

## Request lifecycle and conventions

- **Sessions**: random 256-bit token in an `httpOnly`, `SameSite=Lax` (and `Secure` in production) cookie named `auditova_session`. Only its SHA-256 hash is stored in `sessions`; sessions expire after 30 days and are touched at most hourly.
- **Passwords**: Node `scrypt` (N=16384, r=8, p=1, 64-byte key) with a per-password salt, stored as `scrypt$N$r$p$salt$hash` so parameters can be raised later. Password policy rejects short, common, and email-derived passwords. Login checks a dummy hash for unknown accounts to reduce timing leaks.
- **CSRF**: every mutating cookie-authenticated route calls `assertSameOrigin(req)` (checks `Origin` against `APP_URL` and rejects `Sec-Fetch-Site: cross-site`). Paddle webhooks and the cron endpoint are server-to-server and authenticate by signature/secret instead.
- **Errors**: uniform `{ "error": { "code", "message", "details?" } }` produced by `handleRouteError`. Notable codes: 400 `VALIDATION_ERROR`/`INVALID_FORMAT`/`EMPTY_UPDATE`, 401 `UNAUTHENTICATED`/`INVALID_CREDENTIALS`, 402 `QUOTA_EXCEEDED`/`UPGRADE_REQUIRED`, 403 `CASE_LIMIT` (case/links/notes caps), `EMAIL_NOT_VERIFIED`, `BAD_ORIGIN`, 404 `NOT_FOUND` (also used for other users' resources — no existence leaks), 409 `CASE_BUSY`/`RUN_NOT_COMPLETE`/`ALREADY_ON_PLAN`/`NO_BILLING_ACCOUNT`, 429 `RATE_LIMITED` with `Retry-After`, 503 `BILLING_NOT_CONFIGURED`/`CRON_NOT_CONFIGURED`/`WEBHOOK_NOT_CONFIGURED`.
- **Rate limits** (Postgres fixed-window, survives multi-instance deploys): signup 10/h/IP, login 60/15 min/IP + failed-login counter per account, forgot 10/15 min/IP + 3/15 min/email, reset 15/15 min/IP, verify 20/15 min/IP + resend 3/15 min/user, password change 8/15 min/user, case create 30/h/user, audit start 30/h/user, account export 3/h/user, delete 5/15 min/user.
- **Security headers** (`next.config.ts`): strict CSP (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, no external script/style origins), `nosniff`, `X-Frame-Options: DENY`, referrer policy, permissions policy, COOP, HSTS in production, `no-store` on `/api/*`.
- **SSRF protection** for user-submitted links: only `http(s)`, DNS resolution + private/loopback/link-local/reserved range blocking, redirect re-validation, size and content-type caps.

## API surface

| Route | Methods | Auth | Notes |
| --- | --- | --- | --- |
| `/api/health` | GET | public | DB ping + capability report (engine, web search, Reddit, billing, email, demo) |
| `/api/auth/signup` | POST | public | Rate-limited; creates account + session; welcome email |
| `/api/auth/login` | POST | public | Rate-limited per IP + account |
| `/api/auth/logout` | POST | cookie | Revokes session, clears cookie |
| `/api/auth/me` | GET | cookie | User + public quota + verification flag |
| `/api/auth/verify` | POST | public | Single-use email verification token |
| `/api/auth/resend-verification` | POST | cookie | Rate-limited |
| `/api/auth/forgot` | POST | public | Always generic response; emails reset link if account exists |
| `/api/auth/reset` | POST | public | Single-use token; revokes all sessions |
| `/api/auth/password` | POST | cookie | Requires current password; keeps current session, revokes others |
| `/api/auth/google`, `/api/auth/google/callback` | GET | public | OAuth 2.0 code flow with state cookie; only active when configured |
| `/api/account/export` | GET | cookie | JSON archive of account data; rate-limited |
| `/api/account/delete` | POST | cookie | Requires password (or typed confirmation for OAuth-only); blocked while an active Paddle subscription exists; cascades |
| `/api/cases` | GET, POST | cookie | List active (or `?archived=1`) / create (verified email if required; plan limits) |
| `/api/cases/[id]` | GET, PATCH, DELETE | cookie | Read with runs / partial update / archive (idempotent) |
| `/api/cases/[id]/archive` | POST | cookie | `{ archived: boolean }`; unarchive re-checks active-case limit |
| `/api/cases/[id]/audits` | POST | cookie | Start a hearing (quota + busy check; schedules first step) |
| `/api/runs/[id]` | GET | cookie | Run payload (run, report if complete, evidence, entitlements) |
| `/api/runs/[id]/tick` | POST | cookie | Advance at most one step, return payload |
| `/api/runs/[id]/cancel` | POST | cookie | Cancel queued/running run + refund one credit |
| `/api/runs/[id]/export` | GET | cookie | Pro/Ultra only: `?format=envelope|json|csv` |
| `/api/runs/[id]/share` | POST | cookie | Pro/Ultra only: `{ enabled: boolean }` |
| `/api/billing/checkout` | POST | cookie | Creates Paddle transaction for `pro`/`ultra` |
| `/api/billing/portal` | POST | cookie | Paddle customer portal session |
| `/api/billing/webhook` | POST | Paddle signature | Idempotent subscription/transaction event processing |
| `/api/billing/dev-plan` | POST | cookie | Local/staging only (`ALLOW_DEV_BILLING=true` and `NODE_ENV !== 'production'`), else 404 |
| `/api/cron/sweep` | GET, POST | `Authorization: Bearer $CRON_SECRET` or `x-cron-secret` | Zombie timeout, stale-run resume, expired session + rate-limit cleanup |

## Hearing pipeline

**Step plan** (`src/lib/pipeline/steps.ts`), persisted on the run so a hearing finishes with the plan it started under:

```
intake → research_communities → research_web → research_builders → mine_evidence
→ score_dimensions → debate_opening → debate_rebuttal_1..N → citation_guard → judge → finalize
```

`N` = `debateRounds` from the plan: Free 1 (11 steps), Pro 2 (12), Ultra 3 (13).

**State machine** (`src/lib/pipeline/runner.ts`):

- `createAuditRun(userId, caseId)` runs in one transaction with a per-user advisory lock (`pg_advisory_xact_lock`): verifies the case is active, no hearing is already queued/running on that case (`CASE_BUSY`), the user has quota (`QUOTA_EXCEEDED` with `{plan, used, limit, period_end}`), inserts the run (version = max + 1) with a snapshot of the case, budget and step plan, charges one `audit_started` usage event, updates the case to `running`, and logs `audit_created`.
- `advanceRun(runId, { maxSteps })` claims the run by atomically setting `status='running'`, a 120-second lease (`lease_until`) and `heartbeat_at`, only if the run is `queued|running` and the lease is absent/expired. The state blob (`state jsonb`: intake, query plan, source statuses, exhibits, raw dimension scores, scoring, debate, ruling, audit, final report) is loaded, the step at `step_index` executes, then the state, progress, usage and counters are persisted and the lease cleared.
- **Failure handling**: a thrown step increments `attempts` and clears the lease so the next tick retries. After 3 failed attempts (`MAX_STEP_ATTEMPTS`) the run becomes `failed`, the case status is recomputed (`ready` if it has any sealed report, else `failed`), the audit credit is refunded (`audit_refund`, reason `run_failed`), and `audit_failed` is recorded. A run with no remaining steps but not finalized fails loudly (`run_inconsistent`) and refunds.
- **Cancellation** (`cancelRun`) is allowed for the owner on `queued|running` runs only: status `cancelled`, case returns to `draft` (or `ready` if it already has a report), one refund (`cancelled_by_user`), `audit_cancelled` event. Double cancels are no-ops and never double-refund.
- **Refunds** are idempotent by construction: a unique-ish conditional insert creates `audit_refund` only when an `audit_started` exists for that run and no refund exists yet.
- **Driving the run**: `POST /api/cases/[id]/audits` schedules one background step (`scheduleBackground` → Next `after()` in a request scope, detached promise in tests); the hearing page polls `POST /api/runs/[id]/tick`, one step per call, and re-renders collected evidence progressively. Each tick is cheap for finished/foreign runs (no-op / 404).
- **Cron sweep** (`sweepStaleRuns`): runs older than 2 hours with no live lease are timed out (`failed`, error `Hearing timed out`, case updated, refund `run_timeout`, `audit_timed_out` event). Runs under 2 hours old with no live lease are resumed in priority order (ultra → pro → free, oldest first) up to the limit. The route also deletes sessions expired > 7 days ago and rate-limit rows older than 2 days.

**Budgets** are snapshotted on the run from the plan (queries, max evidence docs, debate rounds, max LLM calls, max input chars per call) and enforced inside the LLM client and research orchestrator so a run cannot overspend its plan.

## Research

`src/lib/research/orchestrator.ts` executes the query plan stage by stage and records a `SourceStatus` per source (ok / skipped / error + count + note) so reports can state exactly what ran and what was skipped and why.

- **Keyless, always attempted**: Hacker News (Algolia), GitHub repositories, Wikipedia, arXiv, Product Hunt (Atom feed), and user-submitted links via the SSRF-safe fetcher.
- **Key-gated**: Reddit (OAuth client-credentials) and an optional PullPush archive fallback (`PULLPUSH_ENABLED=true`, off by default); web search adapters — Exa (primary), Tavily, Brave, Serper (`WEB_SEARCH_PROVIDER` pins one, otherwise the first configured wins).
- **Relevance**: `src/lib/research/relevance.ts` scores each strided document against the case (keyword hits, title boosts, source priors, recency) transparently; documents below `MIN_DOC_RELEVANCE = 0.25` are dropped. Kept documents are normalised, truncated for prompts, and content-hashed (SHA-256) for the envelope.
- **Politeness & limits**: per-request timeout `RESEARCH_TIMEOUT_MS` (default 12 s), redirect limits, response size caps, searches capped by the plan's `queries`, retained docs capped by plan `maxEvidence`.

## Courtroom

**Intake & exhibits** (`rules.ts` / `llm.ts`): intake extracts a one-line thesis, riskiest assumption, target customer, wedge, and testable claims. Evidence is catalogued into exhibits: pain points, competitors, pricing signals, demand signals, market signals, risk signals.

**14-dimension scorecard** (`scoring.ts`, `WEIGHTS_VERSION = 'auditova-14-v1'`):

| Dimension | Weight | External-evidence cap |
| --- | --- | --- |
| Pain Intensity | 12 | ✓ |
| Willingness to Pay | 12 | ✓ |
| Solution Gap | 12 | ✓ |
| Founder–Market Fit | 12 | — (reads the filing itself) |
| Urgency | 8 | ✓ |
| Frequency | 8 | ✓ |
| Market Size | 8 | ✓ |
| Defensibility | 8 | ✓ |
| Market Growth | 4 | ✓ |
| Scalability | 4 | ✓ |
| Clarity of Target Customer | 4 | ✓ |
| Behavior Change Required | 4 | ✓ |
| Mandatory Nature | 2 | ✓ |
| Incumbent Indifference | 2 | ✓ |

- **Evidence cap**: any cap-eligible dimension with zero verified/fuzzy citations is capped at **30/100**; `raw_score` is preserved, `cap_applied`, `evidence_limited` and `cap_reason` are set. Unknown dimension keys are capped conservatively.
- **Weighted score**: Σ(weight × score) / 100 rounded to one decimal. Bands: **BUILD ≥ 68**, **PIVOT 45–67.9**, **KILL < 45** (`verdictForScore`).
- **Confidence**: derived from citation accuracy, grounded claim count, dimension confidence levels and evidence volume; downgraded one level when the citation audit does not pass.
- **Engine override**: when a model writes the ruling but its verdict differs from the arithmetic band of the capped score, the LLM ruling is discarded in favour of the deterministic rules ruling and `judge_verdict_overridden` is recorded. The band is never negotiable.

**Debate**: each side (Prosecution, Defense) files opening statements, then cross-examination rounds (1–3 by plan) answer the opponent's strongest evidence-backed points. Every point has a claim, a side, and citation refs.

**Citation-Faithfulness Guard** (`verify.ts`, `utils/text.ts`):

- Each citation is verified against the retrieved document: **verified** = normalised substring match (whitespace/case/typographic-normalised); **fuzzy** = order-preserving token similarity ≥ 0.90 for quotes of ≥ 8 tokens (≥ 0.95 for shorter); otherwise **unverified**; unknown document → **missing_source**; quotes under 8 characters → unverified.
- A claim is `grounded` only when it has at least one citation and every citation is verified or fuzzy. Rejected citations are stripped from `evidence`, and exhibit `primary_url` is kept only from a verified/fuzzy citation.
- Guarded surfaces: all 14 dimensions, exhibits, every opening/debate point, and judge reasons (`claims_verified`).
- `buildCitationAudit` aggregates claims and citations: totals, grounded/ungrounded claims, verified/fuzzy/unverified/missing_source counts, `grounding_rate` (grounded ÷ total claims, 3 dp), `citation_accuracy` ((verified+fuzzy) ÷ citations), `passed = grounding_rate ≥ 0.80`, and an `unverified_claims` list (claim text, where, issues).
- Rules-engine output is constructed from retrieved quotes, so its citations normally verify; LLM output goes through the same guard, and fabricated quotes are flagged rather than trusted.

**Rules engine vs LLM**: with no provider configured, `detectLlm()` returns null and every stage uses deterministic rules over retrieved evidence; the report's `engine` is `rules`, and a limitation is added explaining scores are transparent heuristics, not model judgement. With a key, stages call the provider through one JSON-returning primitive (retries on 429/5xx, strict JSON extraction) and fall back per-stage to rules if a call fails or exhausts the budget. The report records the actual engine used; if a model was never successfully used, the report says rules.

## Data model

`db/migrations/0001_init.sql` and `0002_case_archive.sql`:

| Table | Purpose |
| --- | --- |
| `users` | Account, scrypt `password_hash`, `email_verified_at`, optional `google_sub`; unique lower(email) |
| `sessions` | `token_hash` (unique), user, expiry, user-agent/ip, last seen |
| `auth_tokens` | Single-use hashed tokens (`verify_email`, `reset_password`) with expiry and `used_at` |
| `subscriptions` | One row per user: plan, status, provider, Paddle ids, price, period, `cancel_at_period_end` |
| `billing_customers` | user ↔ Paddle customer mapping |
| `webhook_events` | Idempotency ledger: `id = type:event_id`, payload, `processed_at` |
| `cases` | The filing + status (`draft|running|ready|failed`), `latest_run_id`, `archived_at` |
| `audit_runs` | Run header (plan, engine, steps, progress, budget, snapshot), resumable `state jsonb`, `usage jsonb`, lease/attempts, share fields |
| `audit_reports` | Sealed report JSON + denormalised verdict/score/grounding columns (one per run) |
| `evidence_documents` | Retrieved, hashed documents per run (`code` EV-xx, source, url, content, hash, relevance) |
| `usage_events` | `audit_started` / `audit_refund` ledger for quota |
| `rate_limits` | Fixed-window counters |
| `email_outbox` | Fallback email store when Resend is not configured |
| `product_events` | Analytics-style product events (audit created/completed/failed/cancelled/timed out, export downloaded, share created, checkout created, dev plan switched, …) |

All user-owned tables cascade from `users` (account deletion is a hard delete). Case deletion is an archive, not a hard delete.

## Quota and billing semantics

- **Effective plan**: no subscription → Free; `active`/`trialing`/`past_due` → subscribed plan; `canceled` keeps the plan only until `current_period_end`; `paused` or expired → Free.
- **Usage period**: active paid subscriptions meter over the Paddle billing period (`current_period_start`/`end`); everyone else over the UTC calendar month.
- **Checkout**: `POST /api/billing/checkout` validates the paid plan, refuses when billing is unconfigured (503), refuses buying the plan you are already active/trialing on (409), then creates a Paddle transaction with `custom_data: { user_id, plan }` and the stored customer id (if any), returning the hosted checkout URL. Paddle webhooks — not the browser — grant entitlements.
- **Webhook**: verifies `Paddle-Signature` (`ts=<unix>;h1=<hex HMAC-SHA256 of "ts:rawBody">`, 5-minute tolerance, constant-time compare, any matching `h1`), rejects invalid JSON/missing event id, records `type:event_id` in `webhook_events` before processing, and returns `duplicate: true` without re-applying when already processed. Subscription events are normalized (status, price, period, `scheduled_change`), matched to a user via `custom_data.user_id`, `billing_customers`, or existing `paddle_subscription_id`, verified to still exist, and upserted. Unknown price ids fall back to the prior plan. `transaction.*` events are recorded for audit; other events are ignored. Processing failures return 500 and leave the event unprocessed so Paddle's retry can succeed.
- **Dev plan switcher**: only when `ALLOW_DEV_BILLING=true` and not production; writes a `billing_provider='dev'` subscription and clears Paddle linkage.

## Exports, sharing, email

- **Exports** are built on demand from the sealed report and stored evidence documents; see [EVIDENCE-ENVELOPE.md](EVIDENCE-ENVELOPE.md).
- **Share links** use a 144-bit random base64url token stored on the run. Enabling reuses an existing token (no token churn); disabling hides the link while keeping the token. Public resolution requires `share_enabled = true`, `status = 'completed'` and a sealed report. Only the owner can toggle, and only Pro/Ultra can enable. Free users can always disable.
- **Email** (`src/lib/email.ts`): templated transactional emails (welcome, verify, reset, audit complete, account deleted). With `RESEND_API_KEY`, messages are sent through Resend's HTTP API; without it, each email is written to `email_outbox` so nothing is lost in dev. Completion email is claimed exactly once per run via a conditional `product_events` insert.

## Testing strategy

- Pure logic (guard, scoring, envelope, relevance, text, Paddle normalization/signature) is unit-tested without a database.
- Service and route-handler integration tests run against a dedicated Postgres database (`TEST_DATABASE_URL`, default `auditova_test`). Route tests invoke the exported handlers directly with real `Request` objects, real sessions and real guards; only `next/headers` is mocked (a mutable cookie jar). Each file resets the schema's tables before running.
- Network is never required by `npm test`: the only pipeline step executed in tests is the offline `intake`, and Paddle HTTP is mocked with `fetch` stubs.
- `tests/live-smoke.test.ts` is opt-in (`LIVE_SMOKE=1` / `npm run test:live`) and runs a complete hearing against keyless public sources (or whichever keys are configured), asserting structure, score/cap consistency, guard invariants, envelope round-trip and signature behaviour before deleting its throwaway user.
