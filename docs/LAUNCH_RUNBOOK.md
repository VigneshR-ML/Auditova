# Auditova Monday Launch Runbook

This runbook governs a Cloudflare-fronted `web`, one API service, scheduled research and export workers, and one Supabase project. Before cutover, record the selected API and worker host in the private launch ticket. `docs/HOSTING_PLAN.md` is authoritative for the supported AWS-primary and Render-fallback topology; Cloud Run manifests are reference-only unless explicitly approved for this release. Do not add another database, auth provider, object store, cache service, or always-on worker. Supabase is the system of record.

## Launch Constraints

- Name one launch owner, one technical owner, and one rollback approver. Record their names and phone numbers in the private launch ticket, not this repository.
- All Monday times below use the launch owner's declared timezone. Put the timezone and calendar date in the launch ticket before Friday.
- Keep research and export work behind the database claim/lease logic. Overlapping scheduled executions are permitted only because claims use row locking and lease tokens.
- The shared evidence cache stores canonical public-source documents only. It never stores conclusions, arguments, verdicts, scores, packet citation IDs, private case facts, or unpublished submissions. Every run still builds a fresh evidence packet and performs fresh reasoning.
- Production research runs execute only sources that are approved in the run's source plan. Free scholarly adapters (OpenAlex, arXiv, Europe PMC, Crossref) need no paid entitlement; the official paid Reddit Data API additionally requires the `source.reddit` capability, so only Pro and Ultra can run it. A plan with no enabled source still fails closed with `SOURCE_POLICY_BLOCKED`, and production Reddit never falls back to demo fixtures or keyless RSS.
- Billing checkout creates a Paddle transaction server-side and returns Paddle's hosted checkout URL; the API accepts only HTTPS `*.paddle.com` URLs. Entitlement is granted exclusively by the signed `subscription.*` webhook, never by checkout creation. Paid-plan launch is still blocked until the checkout and webhook flows pass Paddle sandbox and a controlled live transaction.
- `scripts/verify-production.sh` validates configuration, API health, migration objects, RLS metadata, the private bucket, the service-only evidence cache, and source-policy metadata. It does not execute source adapters or Paddle flows.

## Account And Access Setup (Thursday)

1. Create organization-owned Supabase, Cloudflare, Paddle, DNS registrar, GitHub, and selected API/worker host accounts. Create a Google Cloud account only when the Cloud Run reference path is explicitly selected. Do not use a founder's personal ownership as the only owner.
2. Require MFA for every owner and administrator.
3. Add two owners to the selected API/worker host, Supabase, Cloudflare, the DNS provider, and Paddle. Use least-privilege roles for everyone else.
4. Store recovery codes and break-glass credentials in the company password manager.
5. Confirm the billing card, billing-alert email, legal business name, support email, privacy URL, and terms URL in each provider.
6. In GitHub, protect the release branch, require CI, disable direct pushes, and review installed GitHub Apps.
7. Record the selected host account and deployment identifiers, Supabase project reference, Cloudflare account, Paddle account/environment, domain registrar, and all owner identities in the private launch ticket.

## Supabase Setup (Thursday)

1. Create one production Supabase project in the region nearest the expected users and selected API/worker host.
2. Save the project URL, anon key, service-role key, and database password in the password manager. Store the service-role key in the selected host's secret manager and mount it only on the API and worker workloads.
3. Install and authenticate the Supabase CLI, then link production:

   ```bash
   supabase login
   supabase link --project-ref <production-project-ref>
   supabase db push --dry-run
   supabase db push
   ```

4. Confirm migrations `202609280001`, `202609290001`, `202609290002`, `202610020001`, `202610020002`, `202610030001`, `202610040001`, `202610060001`, `202610080001`, and `202612150001` appear in `supabase_migrations.schema_migrations`.
5. In Storage, create bucket `auditova-private` with **Public bucket disabled**. Do not add anonymous read policies; the backend uses the service role and signed URLs.
6. In Authentication, set Site URL to `https://app.<domain>` and add `https://app.<domain>/auth/callback` as an allowed redirect URL. Remove broad wildcard production redirects.
7. Disable unused auth providers. Configure the production email provider before enabling email sign-in for customers.
8. Confirm Point-in-Time Recovery availability for the selected plan. If unavailable, take an on-demand logical backup before cutover:

   ```bash
   supabase db dump --linked --file production-prelaunch.sql
   ```

9. Keep the backup encrypted, outside the repository, and test that it is non-empty.
10. Use the Supabase **session pooler** connection string for the selected API and worker host. Change its scheme only from `postgresql://` to `postgresql+asyncpg://`; retain the generated host, port, user, database, and query parameters.

## Cloud Run Reference Setup (Thursday, only if explicitly selected)

Deploy one API service and two scheduled jobs in `us-central1` unless the launch ticket records another region with its free-tier impact.

| Runtime | Definition | Trigger | Production behavior |
| --- | --- | --- | --- |
| `api` | `deploy/cloud-run/api-service.yaml` | HTTPS traffic | Scale-to-zero Cloud Run service |
| `research-worker` | `deploy/cloud-run/research-worker-job.yaml` | Every 2 minutes | Bounded Cloud Run Job execution |
| `export-worker` | `deploy/cloud-run/export-worker-job.yaml` | Every 10 minutes | Bounded Cloud Run Job execution |

Do not expose either worker job publicly. Health checks `/health` for API; worker progress is supervised through database claims, leases, heartbeats, Cloud Run execution status, and scheduler history.

Create Secret Manager secrets before deploying. Do not place secret values in YAML, shell history, CI logs, or the repository:

```text
auditova-database-url
auditova-supabase-anon-key
auditova-supabase-service-role-key
auditova-internal-dispatch-secret
auditova-field-encryption-key
auditova-abuse-hash-secret
auditova-paddle-api-key
auditova-paddle-webhook-secret
auditova-openai-api-key
auditova-tavily-api-key
auditova-reddit-client-id
auditova-reddit-client-secret
auditova-reddit-username
auditova-reddit-password
```

Pin each `secretKeyRef` to a numeric Secret Manager version rather than leaving them on `latest` for production API and worker executions.

Set these non-secret values on API and both worker jobs:

```text
ENVIRONMENT=production
SUPABASE_URL=https://<project-ref>.supabase.co
SUPABASE_STORAGE_BUCKET=auditova-private
WORKER_RELEASE=<git-sha-or-release-id>
ENABLE_DEMO_RESEARCH=false
APP_ORIGINS=https://app.<domain>
CORS_ORIGINS=https://app.<domain>
TRUSTED_HOSTS=<cloud-run-host>,127.0.0.1,localhost
METHODOLOGY_VERSION=1.5
EVIDENCE_CACHE_TTL_DAYS=90
EVIDENCE_CACHE_MAX_ROWS=5000
EVIDENCE_CACHE_MAX_BYTES=209715200
```

Use `SERVICE_ROLE=api` on API and `SERVICE_ROLE=worker` on both jobs. Set `WORKER_MODE=research`, `WORKER_MAX_RUNTIME_SECONDS=3000` on research, and `WORKER_MODE=export`, `WORKER_MAX_RUNTIME_SECONDS=540` on export. The research Cloud Run timeout is 3300 seconds and the export timeout is 600 seconds, leaving a shutdown buffer below each platform timeout. Add provider credentials such as `OPENAI_API_KEY`, `REDDIT_CLIENT_ID` / `REDDIT_CLIENT_SECRET` (+ `REDDIT_USERNAME` / `REDDIT_PASSWORD` for script-type apps), or `TAVILY_API_KEY` only after the corresponding adapter has been approved and tested.

Generate independent values locally and put them directly in Secret Manager; never commit the output:

```bash
openssl rand -hex 32
openssl rand -hex 32
python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'
```

Deploy with placeholders replaced:

```bash
PROJECT_ID=<project-id> \
PROJECT_NUMBER=<project-number> \
REGION=us-central1 \
REPOSITORY=<artifact-registry-repository> \
IMAGE_TAG=<release-sha> \
API_SERVICE_ACCOUNT_EMAIL=<api-service-account> \
WORKER_SERVICE_ACCOUNT_EMAIL=<worker-service-account> \
SCHEDULER_SERVICE_ACCOUNT_EMAIL=<scheduler-service-account> \
./deploy/cloud-run/deploy.sh
```

The research scheduler identity must be able to execute Cloud Run jobs. Deploy each runtime once on Thursday. Keep customer DNS uncut and do not announce availability.

## Cloudflare Web Setup (Thursday)

1. Install web dependencies with `npm --prefix web ci`.
2. Set the `AUDITOVA_API_URL` GitHub secret to the current backend HTTPS URL (see `docs/HOSTING_PLAN.md` for which backend is live). CI injects it into the worker at deploy time. The browser never calls the backend directly; Next.js route handlers proxy authenticated requests server-side.
3. Set public build variables:
   ```text
   NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key>
   ```
4. Never expose the Supabase service-role key to web.
5. Build and adapt the app without R2-backed incremental caching:
   ```bash
   npm --prefix web run build:cloudflare
   ```
6. Deploy the generated OpenNext worker:
   ```bash
   npm --prefix web run deploy:cloudflare
   ```

`NEXT_PUBLIC_*` values are intentionally public and must be present during the build. `AUDITOVA_API_URL` is server-only and comes from the GitHub secret of the same name. The backend HTTPS URL remains necessary for Paddle webhooks and operator health checks; backend hosting (AWS primary, Render fallback) is tracked in `docs/HOSTING_PLAN.md`.

## Observability Setup (Thursday)

1. PostHog (product analytics): create a free project, then set the GitHub Actions secret `NEXT_PUBLIC_POSTHOG_KEY` to its project API key. `NEXT_PUBLIC_POSTHOG_HOST` defaults to `https://us.i.posthog.com`.
2. Sentry (error tracking): create one JavaScript/Next.js project for web and one Python project for the backend, then set `NEXT_PUBLIC_SENTRY_DSN` in GitHub secrets and replace the empty `SENTRY_DSN` values in `deploy/cloud-run/*.yaml`.
3. Both integrations stay inert while their key or DSN is empty, so deploy order does not depend on them.

## Domain And DNS Setup (Friday)

1. Use `app.<domain>` for Cloudflare web. Keep the apex domain unchanged unless it is intentionally redirected to `app`.
2. Add `app.<domain>` as the Cloudflare web custom domain.
3. At the DNS provider, create the exact record Cloudflare displays for `app.<domain>`. Do not copy example targets from this document.
4. Set TTL to 300 seconds by Friday 12:00. If the DNS provider flattens CNAMEs, enable flattening only as required by that provider.
5. Remove conflicting A, AAAA, and CNAME records for the hostname.
6. Wait for Cloudflare to show valid TLS certificates. Verify from a network outside the office:

   ```bash
   curl --fail --show-error --silent "${AUDITOVA_API_URL%/}/health"
   curl --fail --show-error --silent https://app.<domain>/ >/dev/null
   ```

7. Check DNS from two public resolvers:

   ```bash
   dig +short app.<domain> @1.1.1.1
   dig +short app.<domain> @8.8.8.8
   ```

8. Leave TTL at 300 through Monday. Raise it after 24 stable hours.

## Paddle Setup (Friday)

1. Complete Paddle business verification, payout, tax, default payment link, statement descriptor, support, privacy, terms, and refund settings.
2. Create live Pro and Ultra products and recurring prices. Copy the live `pri_...` IDs to the matching Secret Manager values; never reuse sandbox IDs in production.
3. Create a live notification destination at `${AUDITOVA_API_URL%/}/v1/webhooks/paddle` and subscribe to `subscription.created`, `subscription.updated`, `subscription.activated`, `subscription.paused`, `subscription.resumed`, `subscription.past_due`, and `subscription.canceled`.
4. Copy that endpoint's secret to `PADDLE_WEBHOOK_SECRET`. Do not reuse API keys as webhook secrets.
5. Before enabling paid-plan buttons, pass all of these in sandbox: checkout opens, user identity is written to Paddle `custom_data.auditova_user_id`, successful subscription updates entitlement, duplicate webhook delivery is idempotent, stale delivery does not regress entitlement, cancellation retains access through period end, failed payment removes access as intended, and refund handling matches policy.
6. Run one controlled live purchase with a company-approved card, confirm the webhook is applied in `billing_events` and `subscriptions`, cancel it, and reconcile/refund it in Paddle.
7. If any item in steps 5-6 is not complete, leave paid checkout disabled and launch only the free surface. Environment-variable presence is not payment validation.

## Reddit Paid API Setup (Friday, only when paid Reddit collection is in scope)

1. Subscribe to the Reddit Data API paid usage tier on the Reddit developer portal; confirm billing, quota, and rate limits for the account that will serve production.
2. Create a production Reddit app (`script` type for full search + comments, or `web` type for app-only auth) at `https://www.reddit.com/prefs/apps`. Record the client ID and secret.
3. For script-type apps, use a dedicated Reddit account for the integration; store its username and password in the password manager. Never use a personal account.
4. Set `REDDIT_CLIENT_ID` and `REDDIT_CLIENT_SECRET` (plus `REDDIT_USERNAME` / `REDDIT_PASSWORD` for script-type apps) in Secret Manager for Cloud Run `api` and both worker jobs. Set `REDDIT_SOURCE=official` to require the paid API with no RSS fallback, or `auto` to fall back to keyless RSS when the API is unreachable.
5. Enable the Reddit source policy for production only after steps 1-4 pass a staging run:
   ```sql
   update public.source_policies
   set commercial_status = 'approved',
       production_enabled = true,
       allowed_environments = '["development", "staging", "production"]'::jsonb,
       policy_version = '2',
       contract_ref = '<reddit-data-api-subscription-id>',
       reviewed_at = now(),
       review_due_at = now() + interval '90 days'
   where source = 'reddit';
   ```
6. Run one staging case requesting `reddit` and confirm the run reaches `completed` with `sources_contacted` containing `reddit` in the source manifest. Monitor Reddit API usage and cost after cutover; Reddit bills per call, and comment fetching is capped at 10 posts per search in code.
7. If Reddit is not yet paid and enabled, it stays `contract_required` / production-disabled and the worker fails those runs closed. Launch the scholarly sources instead.

## Friday Release Candidate

1. Stop feature merges at 15:00.
2. Confirm CI passes Ruff format, Ruff lint, mypy, pytest, npm lint, Vitest, Next build, OpenNext Cloudflare build, Playwright, and all container builds.
3. Tag the exact release commit in the private launch ticket.
4. Deploy that image tag to Cloud Run API, both Cloud Run jobs, and Cloudflare web.
5. Run `scripts/verify-production.sh` from a trusted operator machine with production values loaded without printing them:

   ```bash
   ./scripts/verify-production.sh
   ```

6. Manually test account creation, login, logout, session refresh, account isolation with two users, public validation, private export URL expiry, and error pages.
7. Execute one real production-like research run on the scholarly sources. Reddit runs additionally require the paid Reddit setup above; unconfigured Reddit fails the launch gate until it is completed and separately reviewed.
8. Execute the Paddle tests above or explicitly scope Monday to free-only.
9. Record each result, timestamp, tester, release SHA, and evidence link in the private launch ticket.

## Monday Cutover

### 08:00 - Freeze And Baseline

1. Announce the release freeze in the team channel.
2. Confirm Google Cloud, Supabase, Cloudflare, Paddle, and DNS status pages are green.
3. Confirm two operators can access every provider with MFA.
4. Record current Cloud Run revisions, Cloud Run job executions, Cloudflare deployment ID, DNS values, Supabase backup timestamp, and Paddle configuration.
5. Confirm no secret is present in logs, CI output, repository files, or browser bundles.

### 08:30 - Database And Configuration Gate

1. Confirm the production migration ledger and private bucket in Supabase.
2. Confirm every production-enabled `source_policies` row is `approved`, includes `production`, and has `review_due_at` in the future.
3. Confirm all API, worker, and web variables against the lists above using masked Secret Manager and Cloudflare values.
4. Run `./scripts/verify-production.sh` and attach its output to the launch ticket.
5. Stop if verification fails. Do not bypass it.

### 09:00 - Deploy Release

1. Deploy the approved image tag to API.
2. Wait for API health to pass and make three `/health` requests over five minutes.
3. Deploy the approved image tag to both worker jobs. Inspect startup logs and the first scheduled executions for database or configuration errors.
4. Deploy the approved web build to Cloudflare. Wait for `/` health to pass.
5. Verify Cloud Run shows the expected image tag for API and both jobs, and Cloudflare shows the expected web deployment.

### 09:30 - Smoke Test

1. Open `https://app.<domain>` in a clean browser profile.
2. Sign up using a launch-test account, follow the real email path, sign in, refresh, and sign out.
3. Verify authenticated web proxy calls reach API and no service-role material reaches the browser.
4. Verify two test users cannot see each other's cases, reports, campaigns, exports, or subscription data.
5. Verify an export remains private and only its signed URL can download it.
6. Run the tested source-adapter research journey. Stop if it is not complete and correct.
7. If paid launch is in scope, complete the controlled live Paddle purchase and webhook reconciliation. Otherwise confirm paid checkout is unavailable and messaging does not promise it.

### 10:15 - Go/No-Go

Go only if all are true:

- CI and `verify-production.sh` pass on the deployed image tag.
- API and web health have remained green for 45 minutes.
- Authentication and tenant-isolation tests pass.
- A real approved source-adapter run completes, or research is explicitly excluded from launch.
- Paddle checkout and webhook tests pass, or paid plans are explicitly excluded from launch.
- Error rate, database connections, and service memory are stable.
- The rollback approver confirms the recorded rollback targets.

Any unknown is a no-go.

### 10:30 - Public Cutover

1. Enable the customer-facing launch entry point or redirect only after go approval.
2. Publish the announcement with only capabilities tested above.
3. Start the launch monitoring log at five-minute intervals for the first hour.
4. Keep the launch owner, technical owner, and rollback approver available until 14:00.

### 11:30 - Stabilize

1. Review Cloud Run/API/job execution logs, scheduler history, Supabase database/auth logs, and Paddle notifications.
2. Compare signups, API errors, queued runs, failed runs, webhook failures, and database connections with the 08:00 baseline.
3. Resolve or roll back; do not stack speculative fixes on production.

### 14:00 - Handoff

1. Record launch status, known issues, owners, and next checkpoint.
2. End the freeze only if there is no active incident.
3. Keep DNS TTL at 300 until Tuesday 10:30.

## Rollback

Trigger rollback for cross-tenant access, secret exposure, persistent 5xx responses, failed health for five minutes, data corruption, uncontrolled billing, or a queue that cannot drain.

1. Announce rollback and open an incident using `docs/INCIDENT_RUNBOOK.md`.
2. Disable the public launch entry point. For payment incidents, disable the Paddle price/payment link immediately.
3. Pause both Cloud Scheduler triggers to stop new background executions.
4. Roll back web to the recorded last-known-good Cloudflare deployment, and API plus both worker jobs to the recorded last-known-good image tags. Roll back worker jobs only after deciding whether queued jobs are safe for that version.
5. Re-run API/web health and the production verifier.
6. Do not reverse the Supabase migration with ad hoc SQL. The launch migration is additive; leave it in place unless a database incident commander authorizes a tested restore.
7. For confirmed corruption, block writes, capture evidence, and restore to a new Supabase project or use PITR. Never overwrite the only recoverable copy.
8. If DNS itself must roll back, restore the recorded Cloudflare value and verify with public resolvers. Cloud Run/Cloudflare deployment rollback is faster and preferred.
9. Reconcile Paddle transactions and notifications before restoring paid access.
10. Communicate customer impact and the next update time. Preserve logs and write a post-incident review within two business days.
