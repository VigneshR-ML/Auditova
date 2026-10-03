-- Research intelligence foundation. Existing control-plane tables remain unchanged.
create extension if not exists vector;

create table public.source_registry (
  source text primary key,
  display_name text not null,
  source_type text not null default 'research',
  homepage_url text,
  is_active boolean not null default true,
  attributes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index source_registry_active_idx on public.source_registry (is_active);

-- Preserve the existing governance catalog as the initial source registry.
insert into public.source_registry (source, display_name, source_type)
select source, initcap(replace(source, '_', ' ')), 'research'
from public.source_policies
on conflict (source) do nothing;

create table public.evidence_corpus (
  id uuid primary key default gen_random_uuid(),
  source text not null references public.source_registry(source) on delete restrict,
  external_id text not null,
  canonical_url text not null,
  content_hash text not null check (char_length(content_hash) = 64),
  title text,
  excerpt text,
  content_text text,
  language text,
  published_at timestamptz,
  collected_at timestamptz not null default now(),
  embedding_model text,
  embedding vector(1536),
  attributes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (source, external_id)
);
create index evidence_corpus_source_published_idx
  on public.evidence_corpus (source, published_at desc);
create index evidence_corpus_content_hash_idx on public.evidence_corpus (content_hash);
create index evidence_corpus_embedding_hnsw_idx
  on public.evidence_corpus using hnsw (embedding vector_cosine_ops)
  where embedding is not null;

create table public.pain_clusters (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  research_run_id uuid not null references public.research_runs(id) on delete cascade,
  anchor_evidence_id uuid references public.evidence_corpus(id) on delete set null,
  cluster_key text not null,
  title text not null,
  summary text not null,
  status text not null default 'identified'
    check (status in ('identified', 'validated', 'discarded')),
  signal jsonb not null default '{}'::jsonb,
  embedding_model text,
  embedding vector(1536),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (research_run_id, cluster_key)
);
create index pain_clusters_owner_updated_idx
  on public.pain_clusters (owner_id, updated_at desc);
create index pain_clusters_case_status_idx on public.pain_clusters (case_id, status);
create index pain_clusters_embedding_hnsw_idx
  on public.pain_clusters using hnsw (embedding vector_cosine_ops)
  where embedding is not null;

create table public.competitors (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  research_run_id uuid not null references public.research_runs(id) on delete cascade,
  name text not null,
  canonical_domain text not null,
  homepage_url text,
  category text,
  status text not null default 'identified'
    check (status in ('identified', 'active', 'inactive', 'rejected')),
  attributes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (research_run_id, canonical_domain)
);
create index competitors_owner_updated_idx on public.competitors (owner_id, updated_at desc);
create index competitors_case_category_idx on public.competitors (case_id, category);

create table public.competitor_snapshots (
  id uuid primary key default gen_random_uuid(),
  competitor_id uuid not null references public.competitors(id) on delete cascade,
  evidence_id uuid references public.evidence_corpus(id) on delete set null,
  source text references public.source_registry(source) on delete set null,
  content_hash text not null check (char_length(content_hash) = 64),
  observed_at timestamptz not null default now(),
  price_amount numeric(20, 4),
  price_currency text check (price_currency is null or char_length(price_currency) = 3),
  snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (competitor_id, content_hash)
);
create index competitor_snapshots_competitor_observed_idx
  on public.competitor_snapshots (competitor_id, observed_at desc);
create index competitor_snapshots_evidence_idx on public.competitor_snapshots (evidence_id);

create table public.market_stats (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  research_run_id uuid not null references public.research_runs(id) on delete cascade,
  pain_cluster_id uuid references public.pain_clusters(id) on delete set null,
  evidence_id uuid references public.evidence_corpus(id) on delete set null,
  metric_code text not null,
  value numeric(20, 4) not null,
  unit text not null,
  geography text,
  period_start date,
  period_end date,
  recorded_at timestamptz not null default now(),
  attributes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  check (period_end is null or period_start is null or period_end >= period_start)
);
create index market_stats_owner_metric_recorded_idx
  on public.market_stats (owner_id, metric_code, recorded_at desc);
create index market_stats_cluster_idx on public.market_stats (pain_cluster_id);
create index market_stats_evidence_idx on public.market_stats (evidence_id);

create table public.verdict_runs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  case_id uuid not null references public.cases(id) on delete cascade,
  research_run_id uuid not null references public.research_runs(id) on delete cascade,
  pain_cluster_id uuid not null references public.pain_clusters(id) on delete cascade,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed')),
  methodology_version text not null,
  evaluator text,
  input_manifest jsonb not null default '{}'::jsonb,
  verdict jsonb,
  score double precision,
  started_at timestamptz,
  completed_at timestamptz,
  error_code text,
  created_at timestamptz not null default now(),
  check (completed_at is null or started_at is null or completed_at >= started_at)
);
create index verdict_runs_owner_created_idx on public.verdict_runs (owner_id, created_at desc);
create index verdict_runs_cluster_status_idx on public.verdict_runs (pain_cluster_id, status);

create table public.activation_gates (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  verdict_run_id uuid not null references public.verdict_runs(id) on delete cascade,
  gate_code text not null,
  status text not null default 'pending'
    check (status in ('pending', 'passed', 'failed', 'waived')),
  required boolean not null default true,
  threshold jsonb not null default '{}'::jsonb,
  observed jsonb not null default '{}'::jsonb,
  rationale text,
  evaluated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (verdict_run_id, gate_code)
);
create index activation_gates_owner_status_idx on public.activation_gates (owner_id, status);

create table public.cost_ledger (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid references auth.users(id) on delete set null,
  research_run_id uuid references public.research_runs(id) on delete set null,
  verdict_run_id uuid references public.verdict_runs(id) on delete set null,
  provider text not null,
  cost_type text not null,
  usage_unit text,
  quantity numeric(20, 4),
  amount numeric(20, 6) not null,
  currency text not null default 'USD' check (char_length(currency) = 3),
  occurred_at timestamptz not null default now(),
  attributes jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index cost_ledger_run_occurred_idx on public.cost_ledger (research_run_id, occurred_at desc);
create index cost_ledger_owner_occurred_idx on public.cost_ledger (owner_id, occurred_at desc);

create table public.eval_runs (
  id uuid primary key default gen_random_uuid(),
  suite text not null,
  target text not null,
  status text not null default 'queued'
    check (status in ('queued', 'running', 'completed', 'failed', 'cancelled')),
  evaluator_version text not null,
  input_manifest jsonb not null default '{}'::jsonb,
  metrics jsonb not null default '{}'::jsonb,
  error_detail text,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  check (completed_at is null or started_at is null or completed_at >= started_at)
);
create index eval_runs_suite_created_idx on public.eval_runs (suite, created_at desc);
create index eval_runs_status_created_idx on public.eval_runs (status, created_at desc);

alter table public.source_registry enable row level security;
alter table public.evidence_corpus enable row level security;
alter table public.pain_clusters enable row level security;
alter table public.competitors enable row level security;
alter table public.competitor_snapshots enable row level security;
alter table public.market_stats enable row level security;
alter table public.verdict_runs enable row level security;
alter table public.activation_gates enable row level security;
alter table public.cost_ledger enable row level security;
alter table public.eval_runs enable row level security;

create policy pain_clusters_owner on public.pain_clusters
  for select using (owner_id = auth.uid());
create policy competitors_owner on public.competitors
  for select using (owner_id = auth.uid());
create policy market_stats_owner on public.market_stats
  for select using (owner_id = auth.uid());
create policy verdict_runs_owner on public.verdict_runs
  for select using (owner_id = auth.uid());
create policy activation_gates_owner on public.activation_gates
  for select using (owner_id = auth.uid());

revoke all on public.source_registry, public.evidence_corpus, public.competitor_snapshots,
  public.cost_ledger, public.eval_runs from anon, authenticated;
revoke all on public.pain_clusters, public.competitors, public.market_stats,
  public.verdict_runs, public.activation_gates from anon;
grant select on public.pain_clusters, public.competitors, public.market_stats,
  public.verdict_runs, public.activation_gates to authenticated;
