-- Epistemic loop: pre-registered gate thresholds per research run.
-- The worker records the worth/evidence thresholds (plus methodology version)
-- into threshold_snapshot at publish time, so every report can answer what it
-- was judged against. Nullable so existing rows stay valid.
-- Apply with the Supabase SQL editor (production schema is dashboard-owned).

alter table public.research_runs
    add column if not exists threshold_snapshot jsonb;
