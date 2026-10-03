-- Auditova free scholarly sources. Enable OpenAlex/arXiv/Europe PMC/Crossref
-- adapters and gate connectors without an implemented collector to review.
-- Apply after 202609280001_initial_control_plane.sql with the Supabase CLI.

insert into public.source_policies (
  source, policy_version, access_class, commercial_status, production_enabled,
  allowed_environments, attribution_rule, storage_rule, rate_rule, review_due_at
) values
  ('arxiv', '1', 'public_api', 'approved', true, '["development", "staging", "production"]', '{"link_required": true}', '{"raw_snapshot": false, "excerpt_max_chars": 500}', '{"requests_per_second": 1}', now() + interval '90 days'),
  ('europe_pmc', '1', 'public_api', 'approved', true, '["development", "staging", "production"]', '{"link_required": true}', '{"raw_snapshot": false, "excerpt_max_chars": 500}', '{"requests_per_second": 1}', now() + interval '90 days'),
  ('crossref', '1', 'public_api', 'approved', true, '["development", "staging", "production"]', '{"link_required": true}', '{"raw_snapshot": false, "excerpt_max_chars": 500}', '{"requests_per_second": 1}', now() + interval '90 days')
on conflict (source) do update set
  policy_version = excluded.policy_version,
  access_class = excluded.access_class,
  commercial_status = excluded.commercial_status,
  production_enabled = excluded.production_enabled,
  allowed_environments = excluded.allowed_environments,
  attribution_rule = excluded.attribution_rule,
  storage_rule = excluded.storage_rule,
  rate_rule = excluded.rate_rule,
  reviewed_at = now(),
  review_due_at = excluded.review_due_at;

-- Connectors without an implemented collector stay visible but cannot run.
update public.source_policies
set commercial_status = 'review',
    production_enabled = false,
    allowed_environments = '["development", "staging"]'::jsonb,
    policy_version = '2',
    reviewed_at = now(),
    review_due_at = now() + interval '90 days'
where source in ('github', 'hacker_news', 'stack_exchange', 'cordis', 'sec_edgar');
