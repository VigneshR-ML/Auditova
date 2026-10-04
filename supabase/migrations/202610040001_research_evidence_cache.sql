-- Scoped public-source query cache. Additive only.
--
-- This table stores canonical scholarly metadata already returned by approved
-- public providers. It never stores conclusions, arguments, verdicts, scores,
-- packet citation IDs, private case facts, or unpublished user submissions.
-- Every research run still builds a fresh evidence packet and performs fresh
-- reasoning; a cache hit only avoids repeating an approved external query.

create table public.research_evidence_cache (
  id uuid primary key default gen_random_uuid(),
  query_key text not null unique,
  normalized_query text not null,
  source_kind text not null default 'scholarly' check (source_kind = 'scholarly'),
  sources jsonb not null default '[]'::jsonb,
  policy_signature text not null,
  methodology_version text not null,
  shareable boolean not null default true check (shareable is true),
  source_documents jsonb not null default '[]'::jsonb,
  document_count integer not null default 0 check (document_count >= 0),
  payload_bytes integer not null default 0 check (payload_bytes > 0),
  hit_count integer not null default 0 check (hit_count >= 0),
  case_compatibility_key text,
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  expires_at timestamptz not null
);
create index research_evidence_cache_expires_idx
  on public.research_evidence_cache (expires_at);
create index research_evidence_cache_used_idx
  on public.research_evidence_cache (last_used_at nulls first, created_at);

alter table public.research_evidence_cache enable row level security;

-- Service-role only. There are intentionally no anon/authenticated policies:
-- cache rows can encode another tenant's normalized source query.
revoke all on public.research_evidence_cache from anon, authenticated;
