-- Auditova approved public-web sources. The five reviewed sources
-- (hacker_news, stack_exchange, github, sec_edgar, cordis) now ship approved
-- network collectors, so promote them from review to approved production use.
-- YouTube stays gated until its API credential lands.
-- Apply after 202609290001_scholarly_sources.sql with the Supabase CLI.

update public.source_policies
set commercial_status = 'approved',
    production_enabled = true,
    allowed_environments = '["development", "staging", "production"]'::jsonb,
    policy_version = '3',
    reviewed_at = now(),
    review_due_at = now() + interval '90 days'
where source in ('github', 'hacker_news', 'stack_exchange', 'cordis', 'sec_edgar');
