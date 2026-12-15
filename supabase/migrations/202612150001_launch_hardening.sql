-- Client roles must never write directly; all writes go through the backend service role.
revoke insert, update, delete on public.research_snapshots, public.audit_events from authenticated, anon;

-- Public view must hide revoked, expired and closed campaigns.
create or replace view public.public_validation_campaigns with (security_invoker = false) as
  select slug, revision,
    content ->> 'problemStatement' as problem_statement,
    content ->> 'proposedOutcome' as proposed_outcome,
    content ->> 'qualificationQuestion' as qualification_question,
    content -> 'responseOptions' as response_options,
    coalesce((consent_config ->> 'allowFeedback')::boolean, false) as allow_feedback,
    coalesce((consent_config ->> 'allowEmail')::boolean, false) as allow_email,
    coalesce((analytics_config ->> 'allowExplicitCountry')::boolean, false) as allow_explicit_country,
    content ->> 'privacyUrl' as privacy_url
  from public.validation_campaigns
  where status = 'published'
    and share_status <> 'revoked'
    and (expires_at is null or expires_at > now());
