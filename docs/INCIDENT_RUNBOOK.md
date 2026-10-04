# Auditova Incident Runbook

## Roles And Severity

Assign one incident commander (IC), one operations lead, one communications lead, and one scribe. The IC is the only person who changes severity or ends the incident.

| Severity | Definition | First response | Update interval |
| --- | --- | --- | --- |
| SEV-1 | Cross-tenant access, secret compromise, data loss/corruption, uncontrolled charges, or total outage | 5 minutes | 15 minutes |
| SEV-2 | Major feature unavailable, persistent elevated errors, stuck worker queue, or auth/payment degradation | 15 minutes | 30 minutes |
| SEV-3 | Limited impact with a workaround and no security/data risk | 1 business hour | 2 hours |

If severity is unclear, start higher. Never paste tokens, connection strings, user content, payment data, or full webhook bodies into chat or tickets.

## First Ten Minutes

1. Open a timestamped incident channel and private incident document.
2. Record reporter, symptom, first known occurrence, affected surfaces, release image tag, Cloud Run revisions/executions, Cloudflare deployment ID, and providers' status-page state.
3. Assign roles and severity.
4. Freeze deploys and unrelated production changes.
5. Preserve logs before retention windows expire. Redact secrets and personal data.
6. Choose containment before diagnosis when security, data integrity, or billing may be involved.
7. Post an internal update with impact, current containment, owner, and next update time.

## Triage

Run from a trusted operator machine without shell tracing:

```bash
curl --fail --show-error --silent "${AUDITOVA_API_URL%/}/health"
curl --fail --show-error --silent https://app.<domain>/ >/dev/null
dig +short app.<domain> @1.1.1.1
dig +short app.<domain> @8.8.8.8
```

Check, in order:

1. Cloud Run revisions, service/job execution state, scheduler history, CPU, memory, restart count, and API/web/worker logs.
2. Supabase status, database connections, slow queries, auth logs, storage errors, and recent schema changes.
3. Queue shape in `research_runs` and `export_jobs`: queued age, in-progress heartbeat age, and failure codes.
4. Paddle status and notification delivery only when billing is affected.
5. DNS answers and TLS certificate state only when requests do not reach Cloudflare or Cloud Run.
6. The last known-good release and the diff from the active release.

Do not run the production verifier repeatedly during a database saturation event; it opens additional connections. One controlled run is enough after capacity stabilizes.

## Containment Playbooks

### API Or Web Outage

1. If the incident began immediately after deploy, roll back the affected Cloud Run service/job or Cloudflare deployment to the recorded last-known-good image tag/deployment.
2. Keep API and web versions compatible; roll both back when the API contract changed.
3. Verify `/health`, `/`, login, and one read-only authenticated request.
4. If rollback fails, disable the public entry point and post a status update.

### Worker Or Queue Failure

1. Pause both Cloud Scheduler triggers if jobs are corrupting data, retrying aggressively, or consuming uncontrolled provider spend.
2. Do not delete queued or in-progress rows during triage.
3. Identify the oldest queued run, stale heartbeat count, and common error code using read-only SQL.
4. Roll back worker only if old code can safely process the existing queue schema and payloads.
5. Trigger the affected worker job manually once, observe one job end-to-end, then restore its schedule and drain gradually.
6. Verify the queued run uses a currently approved production source policy; an intentionally blocked source is fail-closed behavior, not provider success.

### Supabase Database Or Auth

1. Stop worker first, then disable public writes if database integrity is uncertain.
2. Never disable RLS as a workaround.
3. For connection exhaustion, stop retrying services, reduce replicas, and identify long-running connections before terminating them.
4. For migration failure, do not edit the migration ledger manually. Prefer an application rollback when the migration is backward-compatible.
5. For corruption, preserve the affected database, use PITR or restore a backup to a new project, validate it, then cut services over under IC approval.
6. For auth failure, verify Supabase redirect URLs, Site URL, provider status, and browser clock before rotating keys.

### Cross-Tenant Access Or Data Exposure

1. Declare SEV-1 and disable affected API/web access immediately.
2. Stop worker and revoke public links or signed URLs where possible.
3. Preserve request IDs, access logs, affected object IDs, policy definitions, and deployment IDs without copying customer content into the incident channel.
4. Verify RLS remains enabled and expected policies still exist.
5. Engage legal/privacy owners to determine notification obligations and timelines.
6. Do not restore service until two people independently test tenant isolation.

### Suspected Secret Compromise

1. Declare SEV-1 if a service-role key, database credential, Paddle secret, field-encryption key, or signing secret may be exposed.
2. Revoke or rotate the exposed credential at its source first, then update Secret Manager/Cloudflare and redeploy.
3. Rotate independently: Supabase service-role/anon keys, database password, Paddle API key, Paddle webhook secret, `INTERNAL_DISPATCH_SECRET`, and `ABUSE_HASH_SECRET` as applicable.
4. Treat `FIELD_ENCRYPTION_KEY` separately: rotating it can make existing ciphertext unreadable. Preserve the old key securely and use an approved data-migration plan.
5. Search Git history, CI logs, Cloud Run/Cloudflare logs, build artifacts, browser bundles, support tickets, and chat for exposure. Remove public artifacts but preserve forensic evidence.
6. Review provider audit logs for use from unexpected identities, IPs, or times.

### Paddle Or Billing

1. Disable paid checkout or live prices before investigating uncontrolled charges.
2. Do not infer payment success from environment variables or API health.
3. Compare Paddle notification IDs with `billing_events.provider_event_id`; do not replay by editing database rows.
4. Use Paddle's notification replay only after fixing the cause and confirming webhook idempotency.
5. Reconcile subscription state, entitlement, cancellation period, refunds, and customer communications for every affected transaction.
6. Never collect or store raw card data in Auditova systems.

### DNS Or TLS

1. Compare authoritative DNS with `1.1.1.1` and `8.8.8.8`.
2. Restore recorded CNAMEs and remove conflicting A/AAAA records.
3. Do not disable TLS validation. Wait for Cloudflare certificate issuance and propagation.
4. Prefer Cloud Run/Cloudflare deployment rollback over DNS rollback when traffic already reaches Cloudflare.

## Recovery Verification

1. Confirm API and web health for 15 continuous minutes.
2. Confirm restart counts, error rate, latency, memory, and database connections are stable.
3. Run `scripts/verify-production.sh` once after database health returns.
4. Test login, tenant isolation, one read-only flow, one write flow, and private export access.
5. Test one approved source-adapter run only if research is in scope; record evidence.
6. Test Paddle checkout/webhook only if billing was affected; reconcile the provider record and database record.
7. Trigger the affected worker job manually once and watch one job before allowing normal queue drain.
8. The IC obtains two-person approval before declaring recovery.

## Communications

Each update states: severity, customer impact, start time, containment, current work, and next update time. Do not speculate about cause or promise a recovery time without evidence.

Notify affected customers directly for security, privacy, data-loss, or billing incidents according to legal requirements. Status messages must describe observed impact, not internal provider blame.

## Closeout

1. End the incident only after recovery verification and monitoring ownership are recorded.
2. Preserve a timeline, commands run, query results, provider event IDs, deployment IDs, and decisions in restricted storage.
3. Rotate temporary access and remove emergency permissions.
4. Reconcile all Paddle transactions and any manual data correction.
5. Within two business days, publish a blameless review covering trigger, impact, detection gap, contributing factors, recovery, and assigned actions with due dates.
6. Add a regression test or operational check for every preventable failure mode before closing follow-up work.
