# Auditova

Auditova is an evidence-led validation product. It records a structured case, shows the
policy-approved research plan before any quota is reserved, publishes immutable report
artifacts, and keeps validation, showcase, billing, and privacy data tenant-scoped.

## Development

```bash
cp .env.example .env
pip install -e ".[dev]"
uvicorn auditova.api.main:app --port 8000

# In a second terminal
cd web
cp .env.example .env.local
npm install
npm run dev
```

Set the Supabase browser variables in `web/.env.local`, set the same Supabase URL and
anonymous key in the API `.env`, and set `AUDITOVA_API_URL=http://localhost:8000` in the
web environment. Authentication intentionally fails closed when those values are absent.

The local worker is disabled by default. The only supported local research mode is
deterministic fixtures, enabled explicitly with:

```dotenv
ENABLE_DEMO_RESEARCH=true
REDDIT_SOURCE=demo
```

This prevents a development worker from silently using Reddit or another unapproved
commercial source. Production research adapters must be approved and implemented before
they can be enabled.

## Containers

`docker compose up --build` starts the API, a separate worker, and the web product. Supply
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` to the Compose environment
before building the web image.

## Production Boundary

- Apply every file in `supabase/migrations`, in filename order, to the target Supabase
  project before deployment, including `202610040001_research_evidence_cache.sql`.
  Migrations create the control-plane schema, intelligence tables, audit ledger,
  RLS policies, and narrow public projections.
- `ENVIRONMENT=production` refuses SQLite. Use a `postgresql+asyncpg://` database URL and
  run only a migrated schema.
- Browser requests pass through `web/app/api/v1/[...path]/route.ts`, which obtains the
  Supabase session and forwards only its bearer token to the FastAPI `/v1` API.
- Paddle webhooks are signature-verified, stored, deduplicated, and only apply subscriptions
  whose configured price IDs map to `pro` or `ultra`.
- Exports are durable jobs. The worker generates CSV and JSON artifacts into a private
  Supabase bucket and the API issues short-lived signed URLs only after a job is ready.
  PDF exports fail closed until an approved renderer is configured.
- Production uses scheduled Cloud Run Jobs: `auditova-research-worker` and
  `auditova-export-worker`. Local development can still use `auditova-worker`.
- Cloudflare web is built with `npm --prefix web run build:cloudflare`; no R2-backed
  incremental cache is configured before the first paid customer.
- Deploy Cloud Run with placeholders replaced from `deploy/cloud-run/*.yaml` and
  `deploy/cloud-run/deploy.sh`; only Secret Manager holds production secrets.

## Verification

```bash
ruff check src tests
mypy src
pytest -q
cd web && npm run lint && npm run build && npm run build:cloudflare
```

Frontend component, API-client integration, and browser smoke tests are part of the
release gate:

```bash
cd web
npm run test
npm run test:e2e
```

## Production release gate

Run the migrated API and worker with production secrets, then execute the release
verification from an environment with `psql` access to the target Supabase database:

```bash
ENVIRONMENT=production AUDITOVA_API_URL=https://api.example.com ./scripts/verify-production.sh
```

The script fails closed until the PostgreSQL control-plane migration, private storage
bucket, approved source policy, worker dispatch secret, Paddle configuration, and API
health check are all available. It never prints secret values.
