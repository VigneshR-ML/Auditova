-- Auditova production control plane. Apply with the Supabase CLI before deploying workers.
create extension if not exists pgcrypto;

create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  timezone text not null default 'UTC',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  provider text not null default 'paddle',
  provider_customer_id text unique,
  provider_subscription_id text unique,
  plan_code text not null default 'free' check (plan_code in ('free', 'pro', 'ultra')),
  status text not null default 'free',
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  last_event_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.billing_events (
  id uuid primary key default gen_random_uuid(),
  provider_event_id text not null unique,
  event_type text not null,
  body_sha256 text not null,
  signature_verified boolean not null default false,
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now(),
  applied_at timestamptz,
  error_code text,
  replay_count integer not null default 0
);

create table public.quota_periods (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  quota_type text not null default 'fresh_report',
  plan_code text not null check (plan_code in ('free', 'pro', 'ultra')),
  period_start timestamptz not null,
  period_end timestamptz not null,
  allowance integer not null check (allowance >= 0),
  reserved integer not null default 0 check (reserved >= 0),
  consumed integer not null default 0 check (consumed >= 0),
  released integer not null default 0 check (released >= 0),
  version integer not null default 1,
  updated_at timestamptz not null default now(),
  unique (user_id, period_start, quota_type)
);

create table public.cases (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 180),
  case_input jsonb not null,
  normalized_input jsonb,
  cache_mode text not null check (cache_mode in ('allow', 'fresh', 'private')),
  latest_report_id uuid,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index cases_owner_updated_idx on public.cases (owner_id, updated_at desc) where archived_at is null;

create table public.idempotency_records (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  key text not null,
  request_hash text not null,
  status_code integer not null,
  response jsonb not null,
  created_at timestamptz not null default now(),
  unique (owner_id, endpoint, key)
);

create table public.research_runs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  run_kind text not null default 'initial' check (run_kind in ('initial', 'refresh', 'reopen')),
  parent_run_id uuid,
  status text not null default 'queued' check (status in ('queued', 'preflight', 'collecting', 'normalizing', 'deliberating', 'judging', 'publishing', 'completed', 'failed', 'cancelled')),
  coverage_status text not null default 'pending',
  depth text not null check (depth in ('brief', 'full', 'deep')),
  source_plan jsonb not null default '[]'::jsonb,
  attempt integer not null default 1 check (attempt > 0),
  reservation_entry_id uuid,
  artifact_id uuid,
  worker_release text,
  heartbeat_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  cancellation_requested_at timestamptz,
  error_code text,
  error_detail text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index research_runs_owner_created_idx on public.research_runs (owner_id, created_at desc);
create index research_runs_claim_idx on public.research_runs (status, created_at) where status = 'queued';

create table public.quota_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  quota_period_id uuid not null references public.quota_periods(id) on delete cascade,
  run_id uuid references public.research_runs(id) on delete set null,
  action text not null check (action in ('reserve', 'consume', 'release', 'refund', 'adjust')),
  amount integer not null check (amount > 0),
  reason text not null,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);

alter table public.research_runs
  add constraint research_runs_reservation_entry_fk foreign key (reservation_entry_id) references public.quota_entries(id),
  add constraint research_runs_parent_run_fk foreign key (parent_run_id) references public.research_runs(id);

create table public.run_stages (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.research_runs(id) on delete cascade,
  sequence integer not null check (sequence > 0),
  stage_code text not null,
  status text not null,
  public_message text not null,
  coverage jsonb not null default '{}'::jsonb,
  cost jsonb not null default '{}'::jsonb,
  error_code text,
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  unique (run_id, sequence)
);

create table public.dispatch_attempts (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.research_runs(id) on delete cascade,
  attempt integer not null check (attempt > 0),
  nonce_hash text not null unique,
  request_hash text not null,
  target_release text not null,
  status text not null default 'created',
  response_code integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (run_id, attempt)
);

create table public.source_policies (
  source text primary key,
  policy_version text not null,
  access_class text not null,
  commercial_status text not null check (commercial_status in ('approved', 'contract_required', 'prohibited', 'review')),
  production_enabled boolean not null default false,
  allowed_environments jsonb not null default '[]'::jsonb,
  credential_ref text,
  attribution_rule jsonb not null default '{}'::jsonb,
  storage_rule jsonb not null default '{}'::jsonb,
  rate_rule jsonb not null default '{}'::jsonb,
  contract_ref text,
  reviewed_at timestamptz not null default now(),
  review_due_at timestamptz not null
);

create table public.report_artifacts (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  run_id uuid not null unique references public.research_runs(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete cascade,
  public_fingerprint text,
  compatibility_key text,
  version integer not null check (version > 0),
  report jsonb not null,
  summary jsonb not null,
  methodology_version text not null,
  source_manifest jsonb not null default '{}'::jsonb,
  model_manifest jsonb not null default '{}'::jsonb,
  fresh_until timestamptz not null,
  citation_audit_bps integer not null check (citation_audit_bps between 0 and 10000),
  created_at timestamptz not null default now(),
  invalidated_at timestamptz,
  unique (case_id, version)
);
alter table public.cases add constraint cases_latest_report_fk foreign key (latest_report_id) references public.report_artifacts(id);
alter table public.research_runs add constraint research_runs_artifact_fk foreign key (artifact_id) references public.report_artifacts(id);
create index report_artifacts_cache_idx on public.report_artifacts (owner_id, compatibility_key, fresh_until) where invalidated_at is null;

create table public.validation_campaigns (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  report_id uuid not null references public.report_artifacts(id) on delete restrict,
  slug text not null unique,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  revision integer not null default 1 check (revision > 0),
  content jsonb not null,
  consent_config jsonb not null default '{}'::jsonb,
  analytics_config jsonb not null default '{}'::jsonb,
  published_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.validation_responses (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.validation_campaigns(id) on delete cascade,
  response_value text not null,
  feedback text,
  email_ciphertext text,
  email_hash text,
  explicit_country text check (char_length(explicit_country) = 2),
  contact_consent boolean not null default false,
  consent_policy_version text not null,
  abuse_hash text not null,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (campaign_id, idempotency_key)
);

create table public.consent_events (
  id uuid primary key default gen_random_uuid(),
  response_id uuid references public.validation_responses(id) on delete cascade,
  campaign_id uuid not null references public.validation_campaigns(id) on delete cascade,
  event text not null,
  policy_version text not null,
  created_at timestamptz not null default now()
);

create table public.showcase_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  report_id uuid not null unique references public.report_artifacts(id) on delete restrict,
  slug text not null unique,
  content jsonb not null,
  moderation_status text not null default 'draft' check (moderation_status in ('draft', 'approved', 'rejected')),
  publication_status text not null default 'draft' check (publication_status in ('draft', 'published')),
  rejection_reason text,
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.export_jobs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  report_id uuid not null references public.report_artifacts(id) on delete cascade,
  format text not null check (format in ('csv', 'json')),
  schema_version text not null default '1',
  status text not null default 'queued' check (status in ('queued', 'processing', 'ready', 'failed', 'expired')),
  storage_path text,
  expires_at timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (report_id, format, schema_version)
);

create table public.waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  email_ciphertext text not null,
  email_hash text not null,
  use_case text not null check (char_length(use_case) between 3 and 2000),
  consent boolean not null check (consent),
  source text not null check (char_length(source) between 1 and 64),
  request_hash text not null,
  abuse_hash text not null,
  idempotency_key text not null unique,
  policy_version text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index waitlist_entries_email_hash_idx on public.waitlist_entries (email_hash);
create index waitlist_entries_abuse_created_idx on public.waitlist_entries (abuse_hash, created_at desc);

alter table public.profiles enable row level security;
alter table public.subscriptions enable row level security;
alter table public.quota_periods enable row level security;
alter table public.quota_entries enable row level security;
alter table public.cases enable row level security;
alter table public.idempotency_records enable row level security;
alter table public.research_runs enable row level security;
alter table public.run_stages enable row level security;
alter table public.report_artifacts enable row level security;
alter table public.validation_campaigns enable row level security;
alter table public.validation_responses enable row level security;
alter table public.consent_events enable row level security;
alter table public.showcase_entries enable row level security;
alter table public.export_jobs enable row level security;
alter table public.billing_events enable row level security;
alter table public.dispatch_attempts enable row level security;
alter table public.source_policies enable row level security;
alter table public.waitlist_entries enable row level security;

create policy profiles_owner on public.profiles for all using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy subscriptions_owner on public.subscriptions for select using (user_id = auth.uid());
create policy quota_periods_owner on public.quota_periods for select using (user_id = auth.uid());
create policy quota_entries_owner on public.quota_entries for select using (user_id = auth.uid());
create policy cases_owner_select on public.cases for select using (owner_id = auth.uid());
create policy idempotency_owner on public.idempotency_records for select using (owner_id = auth.uid());
create policy runs_owner on public.research_runs for select using (owner_id = auth.uid());
create policy run_stages_owner on public.run_stages for select using (exists (select 1 from public.research_runs r where r.id = run_id and r.owner_id = auth.uid()));
create policy reports_owner on public.report_artifacts for select using (owner_id = auth.uid());
create policy campaigns_owner_select on public.validation_campaigns for select using (owner_id = auth.uid());
create policy responses_owner on public.validation_responses for select using (exists (select 1 from public.validation_campaigns c where c.id = campaign_id and c.owner_id = auth.uid()));
create policy consent_owner on public.consent_events for select using (exists (select 1 from public.validation_campaigns c where c.id = campaign_id and c.owner_id = auth.uid()));
create policy showcase_owner_select on public.showcase_entries for select using (owner_id = auth.uid());
create policy exports_owner_select on public.export_jobs for select using (owner_id = auth.uid());

revoke all on public.waitlist_entries from anon, authenticated;

create view public.public_validation_campaigns with (security_invoker = false) as
  select slug, revision,
    content ->> 'problemStatement' as problem_statement,
    content ->> 'proposedOutcome' as proposed_outcome,
    content ->> 'qualificationQuestion' as qualification_question,
    content -> 'responseOptions' as response_options,
    coalesce((consent_config ->> 'allowFeedback')::boolean, false) as allow_feedback,
    coalesce((consent_config ->> 'allowEmail')::boolean, false) as allow_email,
    coalesce((analytics_config ->> 'allowExplicitCountry')::boolean, false) as allow_explicit_country,
    content ->> 'privacyUrl' as privacy_url
  from public.validation_campaigns where status = 'published';

create view public.public_showcase_entries with (security_invoker = false) as
  select slug, content, published_at
  from public.showcase_entries where publication_status = 'published';

grant select on public.public_validation_campaigns, public.public_showcase_entries to anon, authenticated;
revoke insert, update, delete on all tables in schema public from anon, authenticated;

insert into public.source_policies (
  source, policy_version, access_class, commercial_status, production_enabled,
  allowed_environments, attribution_rule, storage_rule, rate_rule, review_due_at
) values
  ('github', '1', 'public_api', 'approved', true, '["development", "staging", "production"]', '{"link_required": true}', '{"raw_snapshot": false, "excerpt_max_chars": 500}', '{"requests_per_second": 1}', now() + interval '90 days'),
  ('hacker_news', '1', 'public_api', 'approved', true, '["development", "staging", "production"]', '{"link_required": true}', '{"raw_snapshot": false, "excerpt_max_chars": 500}', '{"requests_per_second": 1}', now() + interval '90 days'),
  ('stack_exchange', '1', 'public_api', 'approved', true, '["development", "staging", "production"]', '{"link_required": true}', '{"raw_snapshot": false, "excerpt_max_chars": 500}', '{"requests_per_second": 1}', now() + interval '90 days'),
  ('openalex', '1', 'registered_api', 'approved', true, '["development", "staging", "production"]', '{"link_required": true}', '{"raw_snapshot": false, "excerpt_max_chars": 500}', '{"requests_per_second": 1}', now() + interval '90 days'),
  ('cordis', '1', 'registered_api', 'approved', true, '["development", "staging", "production"]', '{"link_required": true}', '{"raw_snapshot": false, "excerpt_max_chars": 500}', '{"requests_per_second": 1}', now() + interval '90 days'),
  ('sec_edgar', '1', 'public_api', 'approved', true, '["development", "staging", "production"]', '{"link_required": true}', '{"raw_snapshot": false, "excerpt_max_chars": 500}', '{"requests_per_second": 1}', now() + interval '90 days'),
  ('youtube', '1', 'registered_api', 'review', false, '["development", "staging"]', '{"link_required": true}', '{"raw_snapshot": false}', '{"requests_per_second": 1}', now() + interval '90 days'),
  ('reddit', '1', 'contract', 'contract_required', false, '["development", "staging"]', '{"link_required": true}', '{"raw_snapshot": false}', '{"requests_per_second": 1}', now() + interval '90 days'),
  ('product_hunt', '1', 'contract', 'contract_required', false, '["development", "staging"]', '{"link_required": true}', '{"raw_snapshot": false}', '{"requests_per_second": 1}', now() + interval '90 days');
