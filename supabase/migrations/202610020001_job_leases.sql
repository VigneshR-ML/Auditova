-- Worker claims are fenced by a token so an expired worker cannot complete a reclaimed job.
alter table public.research_runs
  add column lease_token uuid;

alter table public.export_jobs
  add column attempt integer not null default 0 check (attempt >= 0),
  add column lease_token uuid,
  add column heartbeat_at timestamptz;

create index research_runs_stale_lease_idx
  on public.research_runs (status, heartbeat_at)
  where status in ('preflight', 'collecting', 'normalizing', 'deliberating', 'judging', 'publishing');

create index export_jobs_claim_idx
  on public.export_jobs (status, heartbeat_at, created_at);
