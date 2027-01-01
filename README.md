# Auditova — the evidence courtroom for startup ideas

**Every verdict cited. Every citation verified.**

Auditova puts a startup idea on the stand. It gathers live public evidence, scores **14 weighted dimensions**, stages an adversarial hearing (prosecution vs. defense with cross-examination rounds), runs every claim through a **citation-faithfulness guard**, and returns a cited **BUILD / PIVOT / KILL** verdict — with a verifiable Evidence Envelope you can check offline.

> **Provenance.** The originally referenced repository, `https://github.com/VigneshR-ML/Auditova`, was not reachable while this was built (GitHub returned 404 — private or removed). This codebase is a fresh, self-contained implementation of the Auditova product described in the brief. Ideas and patterns credited in source comments: the 14-dimension rubric adapts TweakIdea's public evaluation registry (MIT), the Evidence Envelope borrows the manifest-plus-hash idea from the open-evidence-standard ("Citation is Sovereign"), and the post-generation citation check follows the AI-CourtRoom pattern.

---

## What it does

1. **File a case** — describe the idea, who pays, how it makes money, stage, geography, founder advantage, optional links/notes. Free/Pro/Ultra plans cap active cases, links and notes.
2. **Hearing runs step by step** — every run is resumable and persisted in Postgres: intake → community research → web research → builders & submitted links → exhibit mining → 14-dimension scorecard → opening statements → cross-examination rounds → citation guard → judge's ruling → sealing.
3. **Evidence is live and hashed** — keyless sources always run (Hacker News Algolia, GitHub, Wikipedia, arXiv, Product Hunt, SSRF-safe user-submitted links). Web search (Exa / Tavily / Brave / Serper) and Reddit (OAuth, optional PullPush archive fallback) unlock when keys exist. Every kept document is content-hashed.
4. **The deliberation engine** — with an LLM key, six providers are supported (OpenAI, Anthropic, Google, OpenRouter, Groq, Ollama) with per-run call budgets. With no key, a transparent **rules engine** runs instead and the report says so, explicitly.
5. **Scores that cannot be bought** — dimensions that need external evidence and have no verified citation are **capped at 30/100**; the struck-through raw score stays visible. Weights sum to 100; verdict bands are a pure function of the capped score (BUILD ≥ 68, PIVOT 45–67.9, KILL < 45).
6. **Citation-faithfulness guard** — every quote cited by a dimension, exhibit, debate point or judge reason is re-checked against the retrieved document. Verified (exact/normalised substring), fuzzy (strict token-similarity threshold for long quotes), or rejected. Rejected citations are stripped; the claim is marked `grounded: false`. The guard "passes" at a grounding rate ≥ 80%, and the report shows the rate and every unverified claim.
7. **Verifiable exports** — Pro/Ultra can download an Evidence Envelope (JSON) or spreadsheet-safe CSV. Envelopes carry a SHA-256 integrity hash over a canonical JSON form, optional HMAC-SHA256 signature, per-source manifest with content hashes, per-claim citations with match status/similarity, and the full assessment. Verify offline with `npm run verify:envelope`.
8. **Read-only share links** — Pro/Ultra can toggle a public `/share/<token>` link for a sealed report. Free users are gated with `402 UPGRADE_REQUIRED`.
9. **Billing** — Paddle Billing (sandbox or live): server-created checkout transactions, HMAC-verified webhooks applied idempotently, customer portal. A local-only dev plan switcher is available when `ALLOW_DEV_BILLING=true` and `NODE_ENV !== 'production'`.

## Zero-key by default, upgraded by keys

The app boots and completes real hearings with **only `DATABASE_URL` and `APP_URL`**. Everything else is optional and labelled honestly in the UI and `/api/health`.

| Capability | Without keys | With keys |
| --- | --- | --- |
| Deliberation | Deterministic rules engine (`engine: rules`), labelled in report and limitations | `LLM_PROVIDER` = `openai｜anthropic｜google｜openrouter｜groq｜ollama` (+ `LLM_MODEL`) |
| Web search | Keyless sources only: Hacker News, GitHub, Wikipedia, arXiv, Product Hunt, submitted links | `EXA_API_KEY` (primary) or `TAVILY_API_KEY` / `BRAVE_SEARCH_API_KEY` / `SERPER_API_KEY`; optional `WEB_SEARCH_PROVIDER` pin |
| Communities | Hacker News | `REDDIT_CLIENT_ID` + `REDDIT_CLIENT_SECRET` (OAuth); optional `PULLPUSH_ENABLED=true` archive fallback |
| GitHub limits | Unauthenticated search (10 req/min) | `GITHUB_TOKEN` (30 req/min) |
| Email | Rows in `email_outbox` (visible in DB/account export) | `RESEND_API_KEY` + `EMAIL_FROM` |
| Billing | Free plan only; optional dev plan switcher | `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `PADDLE_PRICE_PRO`, `PADDLE_PRICE_ULTRA`, `PADDLE_ENV` |
| Envelope signing | Integrity hash only (tamper-evident) | `ENVELOPE_SIGNING_SECRET` (HMAC-SHA256 signature) |
| Google sign-in | Hidden | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| Cron sweep | Endpoint returns 503 until configured | `CRON_SECRET` |

Run `npm run check:env` any time to print what the current deployment can actually do (it queries `/api/health` when the server is up and falls back to local env inspection otherwise).

## Quick start

Prerequisites: **Node ≥ 22.12**, **PostgreSQL** (developed and tested on Postgres 17), npm.

```bash
npm install
cp .env.example .env.local          # edit DATABASE_URL / APP_URL as needed
createdb auditova                   # or point DATABASE_URL at any Postgres
npm run db:migrate                  # apply db/migrations/*.sql
npm run seed                        # optional: demo account + public /sample docket
npm run dev                         # http://localhost:3000
```

With `DEMO_MODE=true` (default in `.env.example`), the seed script creates `demo@auditova.app` / `demo-auditova-2026` (override via `DEMO_EMAIL` / `DEMO_PASSWORD`) and runs a real hearing for a sample case ("LedgerLens") through the live pipeline to power the public `/sample` docket. Change or disable the demo account before a real launch.

### Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js dev server / production build / production server |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint (Next.js config) |
| `npm test` | All Vitest suites (unit + integration; live smoke skipped unless opted in) |
| `npm run test:integration` | Integration suites against a real Postgres (`auditova_test`) |
| `npm run test:live` | Opt-in live pipeline smoke (`LIVE_SMOKE=1`, hits keyless public sources) |
| `npm run db:migrate` | Apply forward-only SQL migrations (`-- --reset` drops and re-applies the schema) |
| `npm run seed` | Seed demo account + `/sample` docket (`-- --fresh` regenerates) |
| `npm run verify:envelope -- envelope.json [--secret …] [--json]` | Offline Evidence Envelope verifier |
| `npm run check:env` | Capability report (via `/api/health` or local env) |

### Tests

- **Unit** (`tests/unit`, `tests/relevance.test.ts`): text normalisation/quote matching/CSV escaping, the citation guard, the 14-dimension scoring/caps/verdict math, envelope build/verify/tamper matrix/HMAC/CSV, the offline verifier CLI, the Paddle client/signature/normalisation, relevance ranking.
- **Integration** (`tests/integration`): real Postgres, real route handlers, real sessions and guards. Covers auth/CSRF/rate limits, case limits + archive lifecycle, hearing start/tick/cancel/quota/refunds, export + share gating and round-trips, cron auth + zombie timeout/stale recovery, Paddle webhooks/idempotency/cancel semantics, checkout/portal (mocked Paddle HTTP), dev plan switching.
- **Live smoke** (`tests/live-smoke.test.ts`, opt-in): creates a throwaway user in the configured test database, drives a real hearing through the full pipeline (rules engine + whichever search/LLM keys are configured), asserts guard/scoring/envelope invariants, and cleans up.

```bash
# Full offline suite (creates nothing; expects auditova_test to exist and be migrated):
npm test

# Reset the test database schema first if needed:
DATABASE_URL=postgres://user@127.0.0.1:5432/auditova_test node scripts/migrate.mjs --reset

# Live pipeline smoke (needs outbound network):
TEST_DATABASE_URL=postgres://user@127.0.0.1:5432/auditova_test npm run test:live
```

Integration tests use `TEST_DATABASE_URL` (or `DATABASE_URL_TEST`, or local `auditova_test` by default) and never require optional API keys.

## Plans

| | Free — $0 | Pro — $29/mo | Ultra — $99/mo |
| --- | --- | --- | --- |
| Audits / month | 3 | 25 | 100 |
| Active cases | 2 | 25 | 200 |
| Links / notes | 3 / 3,000 chars | 10 / 8,000 chars | 25 / 20,000 chars |
| Search queries | 8 | 20 | 40 |
| Evidence budget | 30 docs | 70 docs | 130 docs |
| Debate | Opening + 1 round | Opening + 2 rounds | Opening + 3 rounds |
| LLM call budget | 34 | 60 | 95 |
| Exports (Envelope JSON + CSV) | — | ✓ | ✓ |
| Read-only share links | — | ✓ | ✓ |
| Priority hearing queue | — | — | ✓ |

Limits are enforced server-side (create + update), snapshotted onto each run so a hearing finishes with the plan it started with, and pricing display values can be overridden with `NEXT_PUBLIC_PRICE_PRO` / `NEXT_PUBLIC_PRICE_ULTRA`.

## Verifying an Evidence Envelope offline

```bash
curl -b cookies.txt -o envelope.json \
  "http://localhost:3000/api/runs/<run-id>/export"

node scripts/verify-envelope.mjs envelope.json
# signed exports:
node scripts/verify-envelope.mjs envelope.json --secret "$ENVELOPE_SIGNING_SECRET"
# machine-readable:
cat envelope.json | node scripts/verify-envelope.mjs - --json
```

The verifier needs no network and no database. It checks schema, manifest/claim/evidence referential integrity, recomputes the SHA-256 integrity hash using the same canonical JSON rules as the server, and verifies the HMAC signature when a secret is supplied. Exit `0` = valid, `1` = failed, `2` = usage error. See [docs/EVIDENCE-ENVELOPE.md](docs/EVIDENCE-ENVELOPE.md).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — stack, data model, hearing pipeline, research, courtroom/guard/scoring, auth/security, billing, exports, testing.
- [docs/EVIDENCE-ENVELOPE.md](docs/EVIDENCE-ENVELOPE.md) — envelope schema, hashing/signing rules, CLI, CSV format, limitations.
- [docs/LAUNCH-CHECKLIST.md](docs/LAUNCH-CHECKLIST.md) — environment variable reference, deploy steps, Paddle/webhook/OAuth/cron setup, security & legal review, what still needs live keys, known gaps.

## What is verified locally vs. what needs your keys

**Verified in this workspace (no optional keys):** typecheck, lint, 209 automated tests (unit + integration against Postgres 17), the opt-in live smoke (rules engine + keyless sources), a production build, and a production-server smoke covering signup/login, case creation, a full hearing driven to completion, report rendering, Free gating (402), Pro exports (JSON + CSV) with offline verification (unsigned and HMAC-signed, valid and tampered), share links, cron auth, and `/api/health`. The dev plan switcher is covered by integration tests and is correctly disabled under `NODE_ENV=production`.

**Built but only verifiable with the owner's live credentials:** LLM-written deliberations (OpenAI/Anthropic/Google/OpenRouter/Groq/Ollama), paid web search adapters (Exa/Tavily/Brave/Serper), Reddit OAuth, authenticated GitHub limits, Resend delivery, Google OAuth exchange, Paddle sandbox/live checkout, webhook delivery and customer portal, and the actual hosted deployment. Each has unit tests or mocked HTTP tests, but no live credential was available while building. See [docs/LAUNCH-CHECKLIST.md](docs/LAUNCH-CHECKLIST.md) for the exact post-deploy smoke list.

## Legal & data notes

- `src/app/privacy/page.tsx` and `src/app/terms/page.tsx` are **plain-language templates**, not legal advice. Have counsel review them before taking payment or serving users in any jurisdiction.
- Only one first-party cookie is used for auth (`auditova_session`, httpOnly, SameSite=Lax, Secure in production); no analytics or ad trackers are bundled.
- Retrieved pages are treated as claims by their authors, not ground truth. The guard verifies that quotes appear in the cited source; it does not verify that the source itself is correct. Reports carry this and other limitations explicitly.
- No fabricated testimonials, customer logos or usage metrics appear anywhere in the UI.
