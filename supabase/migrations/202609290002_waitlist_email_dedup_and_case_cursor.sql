-- Preserve one consent record per privacy-safe email hash before enforcing deduplication.
with ranked as (
  select id,
    row_number() over (partition by email_hash order by created_at asc, id asc) as position
  from public.waitlist_entries
)
delete from public.waitlist_entries as entry
using ranked
where entry.id = ranked.id and ranked.position > 1;

drop index if exists public.waitlist_entries_email_hash_idx;
alter table public.waitlist_entries
  add constraint waitlist_entries_email_hash_key unique (email_hash);

-- Composite keyset pagination keeps a stable order when updated_at values tie.
create index if not exists cases_owner_updated_id_idx
  on public.cases (owner_id, updated_at desc, id desc)
  where archived_at is null;
