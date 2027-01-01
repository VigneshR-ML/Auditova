-- Grilling sessions, validated briefs, and the public waitlist.

-- ─────────────────────────────────────────────────────────────────────────────
-- Founder grilling (decision tree → validated idea brief)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists grill_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  case_id uuid references cases(id) on delete set null,
  idea_text text not null,
  decision_tree jsonb not null default '[]'::jsonb,
  rounds jsonb not null default '[]'::jsonb,
  answers jsonb not null default '{}'::jsonb,
  brief jsonb,
  status text not null default 'active' check (status in ('active', 'complete', 'abandoned')),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists grill_sessions_user_idx on grill_sessions (user_id, updated_at desc);
create index if not exists grill_sessions_case_idx on grill_sessions (case_id);
drop trigger if exists grill_sessions_updated_at on grill_sessions;
create trigger grill_sessions_updated_at before update on grill_sessions
  for each row execute function set_updated_at();

-- ─────────────────────────────────────────────────────────────────────────────
-- Cases carry an optional validated brief produced by grilling.
-- ─────────────────────────────────────────────────────────────────────────────
alter table cases add column if not exists validated_brief jsonb;

-- ─────────────────────────────────────────────────────────────────────────────
-- Waitlist (landing page form; idempotent by client-supplied key)
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists waitlist_requests (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  use_case text not null default '',
  consent boolean not null default false,
  source text not null default 'landing',
  idempotency_key text,
  created_at timestamptz not null default now()
);
create unique index if not exists waitlist_requests_email_uidx on waitlist_requests (lower(email));
create unique index if not exists waitlist_requests_idem_uidx on waitlist_requests (idempotency_key) where idempotency_key is not null;
