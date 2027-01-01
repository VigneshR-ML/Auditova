-- Soft-archive for cases so deleting a case file keeps audit history and usage
-- records intact while freeing a seat against the plan's active-case limit.

alter table cases add column if not exists archived_at timestamptz;

create index if not exists cases_user_active_idx
  on cases (user_id, updated_at desc)
  where archived_at is null;
