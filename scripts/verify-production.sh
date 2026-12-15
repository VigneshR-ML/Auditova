#!/usr/bin/env bash
set -euo pipefail

required=(
  DATABASE_URL
  SUPABASE_URL
  SUPABASE_ANON_KEY
  SUPABASE_SERVICE_ROLE_KEY
  SUPABASE_STORAGE_BUCKET
  APP_ORIGINS
  CORS_ORIGINS
  TRUSTED_HOSTS
  INTERNAL_DISPATCH_SECRET
  FIELD_ENCRYPTION_KEY
  ABUSE_HASH_SECRET
  AUDITOVA_API_URL
  WORKER_RELEASE
  METHODOLOGY_VERSION
  EVIDENCE_CACHE_TTL_DAYS
  EVIDENCE_CACHE_MAX_ROWS
  EVIDENCE_CACHE_MAX_BYTES
  WORKER_MODE
  WORKER_MAX_RUNTIME_SECONDS
  WORKER_MAX_ITEMS_PER_EXECUTION
)

fail() {
  printf 'ERROR: %s\n' "$1" >&2
  exit 1
}

missing=()
for name in "${required[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    missing+=("$name")
  fi
done

[[ "${ENVIRONMENT:-}" == "production" ]] || fail "ENVIRONMENT must be production."
[[ ${#missing[@]} -eq 0 ]] || fail "Missing required production configuration: ${missing[*]}"
[[ "$DATABASE_URL" == postgresql+asyncpg://* ]] || fail "DATABASE_URL must use postgresql+asyncpg:// in production."
[[ "${ENABLE_DEMO_RESEARCH:-false}" != "true" ]] || fail "ENABLE_DEMO_RESEARCH must remain false in production."
[[ "${METHODOLOGY_VERSION:-}" == "1.5" ]] || fail "METHODOLOGY_VERSION must be 1.5 in production."
[[ "${EVIDENCE_CACHE_TTL_DAYS:-0}" -ge 1 ]] || fail "EVIDENCE_CACHE_TTL_DAYS must be positive."
[[ "${EVIDENCE_CACHE_MAX_ROWS:-0}" -ge 1 ]] || fail "EVIDENCE_CACHE_MAX_ROWS must be positive."
[[ "${EVIDENCE_CACHE_MAX_BYTES:-0}" -ge 1 ]] || fail "EVIDENCE_CACHE_MAX_BYTES must be positive."
[[ "${WORKER_MODE:-}" == "all" || "${WORKER_MODE:-}" == "research" || "${WORKER_MODE:-}" == "export" ]] || fail "WORKER_MODE must be all, research, or export."
[[ "${WORKER_MAX_RUNTIME_SECONDS:-0}" != "0" ]] || fail "WORKER_MAX_RUNTIME_SECONDS must be set."
[[ "${WORKER_MAX_ITEMS_PER_EXECUTION:-0}" -ge 1 ]] || fail "WORKER_MAX_ITEMS_PER_EXECUTION must be positive."
if [[ "${BILLING_ENABLED:-false}" == "true" ]]; then
  billing_required=(PADDLE_API_KEY PADDLE_WEBHOOK_SECRET PADDLE_PRO_PRICE_ID PADDLE_ULTRA_PRICE_ID)
  billing_missing=()
  for name in "${billing_required[@]}"; do
    [[ -n "${!name:-}" ]] || billing_missing+=("$name")
  done
  [[ ${#billing_missing[@]} -eq 0 ]] || fail "Missing billing configuration: ${billing_missing[*]}"
  [[ "${PADDLE_ENVIRONMENT:-}" == "production" ]] || fail "PADDLE_ENVIRONMENT must be production when billing is enabled."
fi
[[ "$AUDITOVA_API_URL" == https://* || "$AUDITOVA_API_URL" == http://localhost:* || "$AUDITOVA_API_URL" == http://127.0.0.1:* ]] \
  || fail "AUDITOVA_API_URL must use HTTPS outside localhost."

command -v curl >/dev/null || fail "curl is required to verify API health."
command -v python >/dev/null || fail "python is required to parse API health JSON."
command -v psql >/dev/null || fail "psql is required to verify the Supabase migration and storage bucket."

health_url="${AUDITOVA_API_URL%/}/health"
health_json=$(curl --fail --silent --show-error --location --max-time 15 --retry 2 --retry-connrefused "$health_url") \
  || fail "The API health endpoint is unreachable."
python -c 'import json, sys; payload = json.loads(sys.argv[1]); raise SystemExit(0 if payload.get("ok") is True else 1)' "$health_json" \
  || fail "The API health endpoint did not return JSON with ok=true."

postgres_url=${DATABASE_URL/postgresql+asyncpg:/postgresql:}
psql_args=("$postgres_url" --no-align --tuples-only --quiet --set=ON_ERROR_STOP=1)

db_true() {
  local label=$1
  local query=$2
  local result
  shift 2
  if ! result=$(psql "${psql_args[@]}" "$@" --command "$query"); then
    fail "$label query failed."
  fi
  result=${result//[[:space:]]/}
  [[ "$result" == "t" ]] || fail "$label check failed."
}

db_true "pgcrypto extension" \
  "select exists(select 1 from pg_extension where extname = 'pgcrypto');"

db_true "Supabase migration ledger" \
  "select to_regclass('supabase_migrations.schema_migrations') is not null;"
db_true "Auditova migration version 202609280001" \
  "select exists(select 1 from supabase_migrations.schema_migrations where version = '202609280001');"
db_true "Auditova migration version 202609290001" \
  "select exists(select 1 from supabase_migrations.schema_migrations where version = '202609290001');"
db_true "Auditova migration version 202609290002" \
  "select exists(select 1 from supabase_migrations.schema_migrations where version = '202609290002');"
db_true "Auditova migration version 202610020001" \
  "select exists(select 1 from supabase_migrations.schema_migrations where version = '202610020001');"
db_true "Auditova migration version 202610020002" \
  "select exists(select 1 from supabase_migrations.schema_migrations where version = '202610020002');"
db_true "Auditova migration version 202610030001" \
  "select exists(select 1 from supabase_migrations.schema_migrations where version = '202610030001');"
db_true "Auditova migration version 202610040001" \
  "select exists(select 1 from supabase_migrations.schema_migrations where version = '202610040001');"
db_true "Auditova migration version 202610060001" \
  "select exists(select 1 from supabase_migrations.schema_migrations where version = '202610060001');"
db_true "Auditova migration version 202610080001" \
  "select exists(select 1 from supabase_migrations.schema_migrations where version = '202610080001');"
db_true "Auditova migration version 202612150001" \
  "select exists(select 1 from supabase_migrations.schema_migrations where version = '202612150001');"

db_true "All migration tables" "
  with expected(name) as (values
    ('profiles'), ('subscriptions'), ('billing_events'), ('quota_periods'), ('cases'),
    ('idempotency_records'), ('research_runs'), ('quota_entries'), ('run_stages'),
    ('dispatch_attempts'), ('source_policies'), ('report_artifacts'),
    ('validation_campaigns'), ('validation_responses'), ('consent_events'),
    ('showcase_entries'), ('export_jobs'), ('waitlist_entries'),
    ('source_registry'), ('evidence_corpus'), ('pain_clusters'), ('competitors'),
    ('competitor_snapshots'), ('market_stats'), ('verdict_runs'), ('activation_gates'),
    ('cost_ledger'), ('eval_runs'), ('research_snapshots'), ('audit_events'),
    ('research_evidence_cache')
  )
  select count(*) = 31 and bool_and(to_regclass('public.' || name) is not null)
  from expected;"

db_true "All migration views" "
  with expected(name) as (values ('public_validation_campaigns'), ('public_showcase_entries'))
  select count(*) = 2 and bool_and(exists(
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = expected.name and c.relkind = 'v'
  ))
  from expected;"

db_true "All explicit migration indexes" "
  with expected(name) as (values
    ('cases_owner_updated_idx'), ('cases_owner_updated_id_idx'),
    ('research_runs_owner_created_idx'), ('research_runs_claim_idx'),
    ('research_runs_stale_lease_idx'), ('export_jobs_claim_idx'),
    ('report_artifacts_cache_idx'), ('waitlist_entries_abuse_created_idx'),
    ('source_registry_active_idx'), ('evidence_corpus_source_published_idx'),
    ('evidence_corpus_content_hash_idx'), ('evidence_corpus_embedding_hnsw_idx'),
    ('pain_clusters_owner_updated_idx'), ('pain_clusters_case_status_idx'),
    ('pain_clusters_embedding_hnsw_idx'), ('competitors_owner_updated_idx'),
    ('competitors_case_category_idx'), ('competitor_snapshots_competitor_observed_idx'),
    ('competitor_snapshots_evidence_idx'), ('market_stats_owner_metric_recorded_idx'),
    ('market_stats_cluster_idx'), ('market_stats_evidence_idx'),
    ('verdict_runs_owner_created_idx'), ('verdict_runs_cluster_status_idx'),
    ('activation_gates_owner_status_idx'), ('cost_ledger_run_occurred_idx'),
    ('cost_ledger_owner_occurred_idx'), ('eval_runs_suite_created_idx'),
    ('eval_runs_status_created_idx'), ('validation_campaigns_expires_idx'),
    ('validation_campaigns_share_status_idx'), ('research_snapshots_case_created_idx'),
    ('research_snapshots_run_kind_idx'), ('audit_events_subject_recorded_idx'),
    ('audit_events_owner_recorded_idx'), ('audit_events_hash_idx'),
    ('research_evidence_cache_expires_idx'), ('research_evidence_cache_used_idx')
  )
  select count(*) = 38 and bool_and(to_regclass('public.' || name) is not null)
  from expected;"

db_true "Row-level security on all migration tables" "
  with expected(name) as (values
    ('profiles'), ('subscriptions'), ('billing_events'), ('quota_periods'), ('cases'),
    ('idempotency_records'), ('research_runs'), ('quota_entries'), ('run_stages'),
    ('dispatch_attempts'), ('source_policies'), ('report_artifacts'),
    ('validation_campaigns'), ('validation_responses'), ('consent_events'),
    ('showcase_entries'), ('export_jobs'), ('waitlist_entries'),
    ('source_registry'), ('evidence_corpus'), ('pain_clusters'), ('competitors'),
    ('competitor_snapshots'), ('market_stats'), ('verdict_runs'), ('activation_gates'),
    ('cost_ledger'), ('eval_runs'), ('research_snapshots'), ('audit_events'),
    ('research_evidence_cache')
  )
  select count(*) = 31 and bool_and(exists(
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = expected.name and c.relrowsecurity
  ))
  from expected;"

db_true "All migration RLS policies" "
  with expected(table_name, policy_name, command) as (values
    ('profiles', 'profiles_owner', 'ALL'),
    ('subscriptions', 'subscriptions_owner', 'SELECT'),
    ('quota_periods', 'quota_periods_owner', 'SELECT'),
    ('quota_entries', 'quota_entries_owner', 'SELECT'),
    ('cases', 'cases_owner_select', 'SELECT'),
    ('idempotency_records', 'idempotency_owner', 'SELECT'),
    ('research_runs', 'runs_owner', 'SELECT'),
    ('run_stages', 'run_stages_owner', 'SELECT'),
    ('report_artifacts', 'reports_owner', 'SELECT'),
    ('validation_campaigns', 'campaigns_owner_select', 'SELECT'),
    ('validation_responses', 'responses_owner', 'SELECT'),
    ('consent_events', 'consent_owner', 'SELECT'),
    ('showcase_entries', 'showcase_owner_select', 'SELECT'),
    ('export_jobs', 'exports_owner_select', 'SELECT'),
    ('pain_clusters', 'pain_clusters_owner', 'SELECT'),
    ('competitors', 'competitors_owner', 'SELECT'),
    ('market_stats', 'market_stats_owner', 'SELECT'),
    ('verdict_runs', 'verdict_runs_owner', 'SELECT'),
    ('activation_gates', 'activation_gates_owner', 'SELECT'),
    ('research_snapshots', 'research_snapshots_owner', 'ALL'),
    ('audit_events', 'audit_events_owner_read', 'SELECT')
  )
  select count(*) = 21 and bool_and(exists(
    select 1 from pg_policies p
    where p.schemaname = 'public'
      and p.tablename = expected.table_name
      and p.policyname = expected.policy_name
      and p.cmd = expected.command
      and p.permissive = 'PERMISSIVE'
      and p.roles = array['public']::name[]
  ))
  from expected
  having (
    select count(*) from pg_policies p
    where p.schemaname = 'public'
      and p.tablename in (
        'profiles', 'subscriptions', 'quota_periods', 'quota_entries',
        'cases', 'idempotency_records', 'research_runs', 'run_stages',
        'report_artifacts', 'validation_campaigns', 'validation_responses',
        'consent_events', 'showcase_entries', 'export_jobs',
        'pain_clusters', 'competitors', 'market_stats', 'verdict_runs',
        'activation_gates', 'research_snapshots', 'audit_events'
      )
  ) = 21;"


db_true "No direct client table DML grants" "
  with expected(name) as (values
    ('profiles'), ('subscriptions'), ('billing_events'), ('quota_periods'), ('cases'),
    ('idempotency_records'), ('research_runs'), ('quota_entries'), ('run_stages'),
    ('dispatch_attempts'), ('source_policies'), ('report_artifacts'),
    ('validation_campaigns'), ('validation_responses'), ('consent_events'),
    ('showcase_entries'), ('export_jobs'), ('waitlist_entries'),
    ('source_registry'), ('evidence_corpus'), ('pain_clusters'), ('competitors'),
    ('competitor_snapshots'), ('market_stats'), ('verdict_runs'), ('activation_gates'),
    ('cost_ledger'), ('eval_runs'), ('research_snapshots'), ('audit_events'),
    ('research_evidence_cache')
  )
  select count(*) = 31 and bool_and(
    not has_table_privilege('anon', 'public.' || name, 'insert')
    and not has_table_privilege('anon', 'public.' || name, 'update')
    and not has_table_privilege('anon', 'public.' || name, 'delete')
    and not has_table_privilege('authenticated', 'public.' || name, 'insert')
    and not has_table_privilege('authenticated', 'public.' || name, 'update')
    and not has_table_privilege('authenticated', 'public.' || name, 'delete')
  ) from expected;"

db_true "No direct client waitlist grants" "
  select
    not has_table_privilege('anon', 'public.waitlist_entries', 'select')
    and not has_table_privilege('anon', 'public.waitlist_entries', 'insert')
    and not has_table_privilege('authenticated', 'public.waitlist_entries', 'select')
    and not has_table_privilege('authenticated', 'public.waitlist_entries', 'insert');"

db_true "Public-view grants" "
  select
    has_table_privilege('anon', 'public.public_validation_campaigns', 'select')
    and has_table_privilege('authenticated', 'public.public_validation_campaigns', 'select')
    and has_table_privilege('anon', 'public.public_showcase_entries', 'select')
    and has_table_privilege('authenticated', 'public.public_showcase_entries', 'select');"

db_true "Configured private Supabase Storage bucket" "
  select exists(
    select 1 from storage.buckets
    where id = :'bucket' and public is false
  );" --set="bucket=$SUPABASE_STORAGE_BUCKET"

db_true "Shared evidence cache is service-only" "
  select exists(
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'research_evidence_cache'
      and c.relrowsecurity
  ) and not exists(
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'research_evidence_cache'
  ) and not has_table_privilege('anon', 'public.research_evidence_cache', 'select')
  and not has_table_privilege('authenticated', 'public.research_evidence_cache', 'select');"

db_true "At least one approved, current production source policy" "
  select exists(
    select 1 from public.source_policies
    where production_enabled
      and commercial_status = 'approved'
      and allowed_environments @> '[\"production\"]'::jsonb
      and reviewed_at <= now()
      and review_due_at > now()
  );"

db_true "No enabled production source policy is unapproved or expired" "
  select not exists(
    select 1 from public.source_policies
    where production_enabled and (
      commercial_status <> 'approved'
      or not (allowed_environments @> '[\"production\"]'::jsonb)
      or reviewed_at > now()
      or review_due_at <= now()
    )
  );"

printf '%s\n' "Production configuration, API health, migration objects, RLS policies, private storage bucket, service-only evidence cache, and source-policy metadata checks passed."
printf '%s\n' "Not tested by this script: source-adapter execution, research completion, Paddle checkout, Paddle webhook delivery, or payment settlement."
