-- Auditova initial schema
-- Postgres 14+. Works on local Postgres, Supabase Postgres, Neon, RDS.

-- ─────────────────────────────────────────────────────────────────────────────
-- Helpers
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function set_updated_at() returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

-- ─────────────────────────────────────────────────────────────────────────────
-- Accounts
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists users (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  name text not null,
  password_hash text,
  email_verified_at timestamptz,
  google_sub text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists users_email_lower_uidx on users (lower(email));
drop trigger if exists users_updated_at on users;
create trigger users_updated_at before update on users
  for each row execute function set_updated_at();

create table if not exists sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  user_agent text,
  ip text,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists sessions_user_idx on sessions (user_id);
create index if not exists sessions_expires_idx on sessions (expires_at);

create table if not exists auth_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  kind text not null check (kind in ('verify_email', 'reset_password')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists auth_tokens_user_kind_idx on auth_tokens (user_id, kind);

-- ─────────────────────────────────────────────────────────────────────────────
-- Billing
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists subscriptions (
  user_id uuid primary key references users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free', 'pro', 'ultra')),
  status text not null default 'active' check (status in ('active', 'trialing', 'past_due', 'canceled', 'paused')),
  billing_provider text,
  paddle_subscription_id text unique,
  paddle_customer_id text,
  price_id text,
  current_period_start timestamptz,
  current_period_end timestamptz,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
drop trigger if exists subscriptions_updated_at on subscriptions;
create trigger subscriptions_updated_at before update on subscriptions
  for each row execute function set_updated_at();

create table if not exists billing_customers (
  user_id uuid primary key references users(id) on delete cascade,
  paddle_customer_id text not null unique,
  created_at timestamptz not null default now()
);

create table if not exists webhook_events (
  id text primary key,
  provider text not null,
  type text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

-- ─────────────────────────────────────────────────────────────────────────────
-- Cases, runs, reports, evidence
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists cases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  title text not null,
  one_liner text not null,
  description text not null,
  customer text not null default '',
  business_model text not null default '',
  price_point text not null default '',
  stage text not null default '',
  geography text not null default '',
  founder_advantage text not null default '',
  links jsonb not null default '[]'::jsonb,
  notes text not null default '',
  status text not null default 'draft' check (status in ('draft', 'running', 'ready', 'failed')),
  latest_run_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists cases_user_updated_idx on cases (user_id, updated_at desc);
drop trigger if exists cases_updated_at on cases;
create trigger cases_updated_at before update on cases
  for each row execute function set_updated_at();

create table if not exists audit_runs (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references cases(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  version int not null default 1,
  title text not null,
  plan text not null default 'free',
  engine text not null default 'rules',
  engine_label text not null default 'Deliberation engine',
  status text not null default 'queued' check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  steps jsonb not null default '[]'::jsonb,
  step_index int not null default 0,
  progress smallint not null default 0,
  current_step text,
  case_snapshot jsonb not null,
  budget jsonb not null default '{}'::jsonb,
  usage jsonb not null default '{}'::jsonb,
  state jsonb not null default '{}'::jsonb,
  attempts int not null default 0,
  error text,
  lease_until timestamptz,
  heartbeat_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  share_enabled boolean not null default false,
  share_token text unique,
  created_at timestamptz not null default now()
);
create index if not exists audit_runs_case_idx on audit_runs (case_id, version desc);
create index if not exists audit_runs_user_idx on audit_runs (user_id, created_at desc);
create index if not exists audit_runs_active_idx on audit_runs (status) where status in ('queued', 'running');

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'cases_latest_run_fk'
  ) then
    alter table cases
      add constraint cases_latest_run_fk foreign key (latest_run_id)
      references audit_runs(id) on delete set null;
  end if;
end $$;

create table if not exists audit_reports (
  run_id uuid primary key references audit_runs(id) on delete cascade,
  case_id uuid not null references cases(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  verdict text not null check (verdict in ('BUILD', 'PIVOT', 'KILL')),
  score numeric(5, 1) not null,
  raw_score numeric(5, 1) not null,
  confidence text not null check (confidence in ('high', 'medium', 'low')),
  summary text not null,
  engine text not null,
  engine_label text not null,
  report jsonb not null,
  grounding_rate numeric(4, 3) not null default 0,
  verified_citations int not null default 0,
  unverified_citations int not null default 0,
  total_citations int not null default 0,
  evidence_count int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists audit_reports_case_idx on audit_reports (case_id, created_at desc);
create index if not exists audit_reports_user_idx on audit_reports (user_id, created_at desc);

create table if not exists evidence_documents (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references audit_runs(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  code text not null,
  source text not null,
  source_label text not null,
  url text not null,
  canonical_url text not null,
  title text not null,
  author text,
  published_at timestamptz,
  snippet text,
  content text not null,
  content_hash text not null,
  kind text not null default 'other',
  query text,
  relevance numeric(4, 3) not null default 0.5,
  metadata jsonb not null default '{}'::jsonb,
  retrieved_at timestamptz not null default now(),
  unique (run_id, canonical_url),
  unique (run_id, code)
);
create index if not exists evidence_run_idx on evidence_documents (run_id);

-- ─────────────────────────────────────────────────────────────────────────────
-- Metering, limits, outbox
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists usage_events (
  id bigserial primary key,
  user_id uuid references users(id) on delete set null,
  run_id uuid references audit_runs(id) on delete set null,
  kind text not null,
  quantity numeric(12, 3) not null default 1,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists usage_events_user_kind_idx on usage_events (user_id, kind, created_at desc);

create table if not exists rate_limits (
  key text primary key,
  window_start timestamptz not null default now(),
  count int not null default 1
);

create table if not exists email_outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references users(id) on delete set null,
  to_email text not null,
  subject text not null,
  html text not null,
  text text not null,
  kind text not null,
  provider text not null default 'outbox',
  provider_id text,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists email_outbox_created_idx on email_outbox (created_at desc);

create table if not exists product_events (
  id bigserial primary key,
  user_id uuid references users(id) on delete set null,
  name text not null,
  props jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists product_events_name_idx on product_events (name, created_at desc);
