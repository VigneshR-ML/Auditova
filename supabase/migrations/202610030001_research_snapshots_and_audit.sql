-- Research reproducibility snapshots and the durable audit ledger.
--
-- Both are additive: existing rows keep working and no column is removed or
-- retyped. The campaign columns extend the existing lifecycle so share, revoke,
-- close, and expiry can be recorded without a separate side table.

alter table public.validation_campaigns
  add column if not exists share_status text not null default 'unshared',
  add column if not exists share_url text,
  add column if not exists shared_at timestamptz,
  add column if not exists revoked_at timestamptz,
  add column if not exists closed_at timestamptz,
  add column if not exists expires_at timestamptz;

-- 'closed' joins the existing lifecycle states; the original check only allowed
-- draft/published/archived, so the constraint is widened rather than replaced.
alter table public.validation_campaigns
  drop constraint if exists validation_campaigns_status_check;
alter table public.validation_campaigns
  add constraint validation_campaigns_status_check
  check (status in ('draft', 'published', 'archived', 'closed'));

create index if not exists validation_campaigns_expires_idx
  on public.validation_campaigns (expires_at)
  where expires_at is not null;
create index if not exists validation_campaigns_share_status_idx
  on public.validation_campaigns (share_status);

create table public.research_snapshots (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  research_run_id uuid references public.research_runs(id) on delete cascade,
  snapshot_kind text not null check (
    snapshot_kind in ('corpus', 'clustering', 'competitors', 'market', 'verdict', 'eval')
  ),
  snapshot_id text not null,
  input_digest text not null,
  methodology_version text not null,
  seed bigint not null default 0,
  policy_signature text not null default '',
  item_count integer not null default 0 check (item_count >= 0),
  manifest jsonb not null default '{}'::jsonb,
  policy_manifest jsonb not null default '{}'::jsonb,
  captured_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (owner_id, snapshot_kind, snapshot_id)
);
create index research_snapshots_case_created_idx
  on public.research_snapshots (case_id, created_at desc);
create index research_snapshots_run_kind_idx
  on public.research_snapshots (research_run_id, snapshot_kind);

create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete cascade,
  actor_id text not null,
  event_type text not null,
  subject_type text not null,
  subject_id text not null,
  payload jsonb not null default '{}'::jsonb,
  chain_sequence bigint not null default 0,
  previous_hash text not null default '',
  entry_hash text not null,
  recorded_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index audit_events_subject_recorded_idx
  on public.audit_events (subject_type, subject_id, recorded_at desc);
create index audit_events_owner_recorded_idx
  on public.audit_events (owner_id, recorded_at desc);
create index audit_events_hash_idx on public.audit_events (entry_hash);

alter table public.research_snapshots enable row level security;
alter table public.audit_events enable row level security;

create policy research_snapshots_owner on public.research_snapshots
  for all using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy audit_events_owner_read on public.audit_events
  for select using (auth.uid() = owner_id);

revoke all on public.research_snapshots, public.audit_events from anon;
grant select, insert on public.research_snapshots, public.audit_events to authenticated;