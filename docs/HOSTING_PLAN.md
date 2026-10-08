# Hosting plan: AWS primary + Render fallback

Decision (2026-10-08): run the Python backend on **AWS for the first 6 months**
(UPI signup, no card, ₹0), with **Render Free + GitHub Actions built now** as
the live fallback -- it carries the launch if AWS setup stalls, and it takes
over when the AWS free plan ends. Web stays on Cloudflare Pages, data on
Supabase, in all cases. Zero application code changes on either track.

The earlier GCP plan (`deploy/cloud-run/*`, project `auditova-prod`) is on hold
and kept for reference only: every billing account is closed and GCP demands a
₹1,000 prepayment. The project can be deleted once AWS is live.

## Track A -- AWS primary (months 0-6)

One `t4g.small` (ARM, 2 GB) in `ap-south-1` (Mumbai) runs everything unchanged:
FastAPI in Docker, research/export as local systemd timers calling the existing
bounded entrypoints (`auditova-research-worker`, `auditova-export-worker`),
secrets in a root-only env file, inbound via Cloudflare Tunnel (no open ports,
no Elastic IP). The VM builds the image itself (`Dockerfile` at repo root), so
no container registry and no local Docker are needed.

Credit math (all inside the $100 signup credit):

| Item | Cost |
|---|---|
| `t4g.small` 24/7 | ~$7.7/mo |
| Public IPv4 (egress only; inbound locked down) | $3.6/mo |
| 20 GB gp3 disk | ~$2/mo |
| Data transfer (launch-scale traffic) | ~$1/mo |
| **Total x 6 months** | **~$80 <= $100** |

Safety rails, in order: the AWS **free plan cannot bill** -- charges only start
if someone upgrades to paid. After signup, cancel the UPI AutoPay mandate in
the UPI app (signup creates one; the free plan issues no invoices so it can
never fire, this is belt-and-braces). Then a **$0.01 budget alert** (free) trips
the moment any charge appears. At month 5 the backend moves back to Track B
unless a paying customer funds the paid plan. On expiry AWS closes the account
(data retained 90 days) -- Track B is already live, so this is a URL switch,
not a rebuild.

User actions for Track A (nothing here needs a card):

1. Sign up at console.aws.amazon.com with an India address, choose **UPI
   AutoPay** as payment method, scan the QR with any UPI app, complete the
   phone OTP. Wait for the "account activated" email.
2. In the UPI app, cancel the AWS AutoPay mandate (GPay/PhonePe: UPI AutoPay /
   mandates -> AWS -> cancel). Keep UPI as the payment method.
3. IAM -> Users -> create `auditova-admin` -> attach `AdministratorAccess`
   (single-purpose account; least-privilege comes later) -> Security
   credentials -> create access key (CLI use) -> send the key id + secret.
4. Send the Supabase `DATABASE_URL` (Session pooler) + `service_role` key
   (dashboard -> Settings -> Database / API). These are needed on both tracks.

Everything after that is CLI from here: `aws` install, key pair, locked-down
security group, instance + user-data (docker, cloudflared, systemd units),
app deploy over SSM + S3 (no GitHub token needed -- the repo stays private),
tunnel route for the API subdomain, budget alert, `/health` + `verify-production.sh`.

## Track B -- Render + GitHub Actions fallback (live before and after AWS)

### B1. API on Render Free (`render.yaml`)

Blueprint deploy: Render dashboard -> New -> Blueprint -> select the
`VigneshR-ML/Auditova` repo (private repos connect via the GitHub App; code
stays private). Fill every `sync: false` variable in the dashboard -- secrets
come from the inventory below, host values are the Render `*.onrender.com`
URL and the public web origin. `plan: free`, region `singapore` (closest to
India). The existing `Dockerfile` already honors `$PORT` and serves `/health`.

Free-plan behavior to expect: the service sleeps after 15 min idle and wakes
on any request (~40-60 s). The web proxy times out after 15 s, so the **first
request after idle returns 503 and a retry succeeds** -- acceptable for launch,
documented here so it is not mistaken for an outage. 750 instance-hours/month
is plenty with workers off Render; Render may occasionally restart free
services (stateless design absorbs this).

### B2. Workers on GitHub Actions

- `.github/workflows/research-worker.yml` -- bounded research pass, safety
  sweep every hour (`23 * * * *`) + `workflow_dispatch` for instant runs.
  `WORKER_IDLE_EXIT_POLLS=30`: idle sweeps exit after ~1 minute, so 24
  runs/day cost ~1 hour/day (~1500/mo with overhead) + on-demand dispatches,
  inside the 2000 free private-repo minutes/month. A run that finds work still
  uses its full 240s budget to drain the queue. Watch usage at repo Settings
  -> Billing; the DB lease (`WORKER_LEASE_SECONDS`) plus serial `concurrency`
  prevents double-processing.
- `.github/workflows/export-worker.yml` -- bounded export pass,
  `workflow_dispatch` only (no recurring export product yet), results land in
  Supabase Storage which the API polls.

Dispatch contract (API -> Actions): `POST
/repos/VigneshR-ML/Auditova/actions/workflows/research-worker.yml/dispatches`
(`{"ref":"main"}`) with a fine-grained PAT scoped to this repo
(Actions: read + write). The built-in `GITHUB_TOKEN` cannot trigger
workflows, which is why the PAT exists. Without the PAT the fallback still
works on the hourly sweep alone (degraded: research starts within the hour).

### B3. Pointing the web at the backend

`AUDITOVA_API_URL` is server-only and read by the Next.js proxy routes. CI
injects it into `web/wrangler.jsonc` at deploy time from the GitHub secret
(`scripts/configure-cloudflare-backend-url.py`; warns when unset so landing
deploys are never blocked, fails on malformed values). Moving between Render
and AWS = set the secret to the new HTTPS URL and re-run the `deploy-web`
workflow manually. The committed `wrangler.jsonc` never contains a real URL.

## Secret inventory

GitHub secret names use the `AUDITOVA_` prefix so they cannot collide with the
web build secrets.

| GitHub secret | Purpose | Source |
|---|---|---|
| `AUDITOVA_API_URL` | Public backend URL for the web proxy | Render URL, later AWS URL (user-visible, set per move) |
| `AUDITOVA_DATABASE_URL` | Postgres pooler for API + workers | User: Supabase dashboard |
| `AUDITOVA_SUPABASE_URL` | Supabase project URL | `gh secret view NEXT_PUBLIC_SUPABASE_URL` |
| `AUDITOVA_SUPABASE_ANON_KEY` | Client-keyed Supabase calls | `gh secret view NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| `AUDITOVA_SUPABASE_SERVICE_ROLE_KEY` | Admin Supabase calls | User: Supabase dashboard |
| `AUDITOVA_OPENAI_API_KEY` | Judge/gate models (paid fallback) | Local `.env` |
| `AUDITOVA_GROQ_API_KEY` | Judge/gate models (free primary) | User: console.groq.com (no card) |
| `AUDITOVA_TAVILY_API_KEY` | Web source | Local `.env` |
| `AUDITOVA_REDDIT_CLIENT_ID/SECRET/USERNAME/PASSWORD` | Reddit source | Local `.env` |
| `AUDITOVA_INTERNAL_DISPATCH_SECRET` | Internal dispatch auth | Generate (`openssl rand -hex 32`) |
| `AUDITOVA_FIELD_ENCRYPTION_KEY` | PII field encryption | Generate (check `security.py` format first) |
| `AUDITOVA_ABUSE_HASH_SECRET` | Abuse-hash HMAC | Generate (`openssl rand -hex 32`) |
| `AUDITOVA_SENTRY_DSN` | Python error tracking | User, later (inert until set) |

Render dashboard variables mirror this table one-to-one (plus `APP_ORIGINS`,
`TRUSTED_HOSTS`, `CORS_ORIGINS` host values). Paddle keys stay out until
billing goes live.

## Verification (both tracks)

1. `curl https://<backend>/health` -> `{"ok": true}`.
2. `ENVIRONMENT=production AUDITOVA_API_URL=https://<backend>
   ./scripts/verify-production.sh`.
3. Submit the waitlist from the live site; confirm the row in Supabase.
4. Create a case; confirm a research run starts (dispatch < 1 min, else the
   next hourly sweep) and minutes accrue sanely.

## Guardrails

- No card anywhere, no prepayment, no autopay left armed. ₹0 until the first
  paying customer.
- Secrets live in GitHub Secrets / Render dashboard / the VM env file only.
  Never in git, never in docs, never in chat logs.
- The repo stays private on every platform used.
