import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Check, Info } from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { getQuotaSnapshot } from '@/lib/usage';
import { creditsBillingConfigured } from '@/lib/billing/paddle';
import { PLANS, PLAN_ORDER, formatPrice } from '@/lib/plans';
import { CheckoutButton, CreditPackButton, DevPlanSwitcher, PortalButton } from '@/components/app/BillingActions';
import { fmtDate, Mark } from '@/components/report/Section';
import type { PlanId } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Plan & billing' };

const STATUS_MARK: Record<string, { label: string; tone: 'support' | 'against' | 'warning' | 'quiet' | 'neutral' }> = {
  active: { label: 'Active', tone: 'support' },
  trialing: { label: 'Trial', tone: 'support' },
  past_due: { label: 'Payment past due', tone: 'against' },
  canceled: { label: 'Cancelled', tone: 'warning' },
  paused: { label: 'Paused', tone: 'quiet' },
};

const STATUS_FALLBACK: { label: string; tone: 'support' | 'against' | 'warning' | 'quiet' | 'neutral' } = {
  label: 'Active',
  tone: 'support',
};

export default async function BillingPage() {
  const session = await getCurrentSession();
  if (!session) redirect('/login');
  const quota = await getQuotaSnapshot(session.user.id);
  const billing = quota.billing;
  const currentPlan = quota.plan;
  const statusUi = STATUS_MARK[billing.status] ?? STATUS_FALLBACK;
  const isPaid = currentPlan !== 'free';
  const canUsePortal = billing.billing_configured && billing.has_billing_account;
  const priceLabel = quota.limits.priceMonthly === 0 ? 'Free forever' : `${formatPrice(quota.limits.priceMonthly)} / month`;

  return (
    <div className="app-page billing-page">
      <div className="app-page-header">
        <div>
          <span className="figure-label">PLAN & BILLING</span>
          <h1>Your plan, usage and billing.</h1>
          <p>
            Plans scale the depth of the hearing — more evidence, more cross-examination rounds and, on paid plans,
            exports and share links.
          </p>
        </div>
        <div className="page-header-actions">
          <Link href="/app" className="button button-secondary">
            Back to docket
          </Link>
        </div>
      </div>

      {/* ── Usage ledger ─────────────────────────────────────────────────── */}
      <div className="usage-ledger" aria-label="Usage this period">
        <div className="usage-primary">
          <span>CURRENT PLAN</span>
          <b>{quota.limits.name}</b>
          <small>{priceLabel}</small>
        </div>
        <div>
          <span>AUDITS USED</span>
          <b>{quota.auditsUsed}</b>
          <small>OF {quota.auditsLimit} INCLUDED</small>
        </div>
        <div>
          <span>REMAINING</span>
          <b>{quota.auditsRemaining}</b>
          <small>RESETS {fmtDate(quota.periodEnd).toUpperCase()}</small>
        </div>
        {!isPaid && (
          <div>
            <span>PILOT CAPACITY</span>
            <b>{quota.globalFreeRemaining}</b>
            <small>OF {quota.globalFreeLimit} FREE HEARINGS LEFT</small>
          </div>
        )}
        <div>
          <span>ACTIVE CASES</span>
          <b>
            {quota.activeCases}
            <small> / {quota.maxActiveCases} SLOTS</small>
          </b>
          <small>EVIDENCE UP TO {quota.limits.maxEvidence} DOCS</small>
        </div>
        <div className="remaining">
          <span>STATUS</span>
          <b>{statusUi.label.toUpperCase()}</b>
          <small>{isPaid ? 'SUBSCRIPTION' : 'NO CARD ON FILE'}</small>
        </div>
      </div>

      {/* ── Current plan ─────────────────────────────────────────────────── */}
      <section className="billing-current" aria-label="Current plan">
        <div>
          <span>CURRENT PLAN / {priceLabel.toUpperCase()}</span>
          <h2>
            {quota.limits.name}{' '}
            {isPaid && billing.current_period_end ? <small>{fmtDate(billing.current_period_end).toUpperCase()}</small> : null}
          </h2>
          <p>{quota.limits.tagline}</p>
          <div>
            <Mark tone={isPaid ? statusUi.tone : 'neutral'}>{isPaid ? statusUi.label : 'No card on file'}</Mark>
            <span>PERIOD RESETS {fmtDate(quota.periodEnd).toUpperCase()}</span>
            <span>
              {quota.activeCases} OF {quota.maxActiveCases} CASE SLOTS IN USE
            </span>
            <span>
              {quota.limits.debateRounds} CROSS-EXAM ROUND{quota.limits.debateRounds === 1 ? '' : 'S'}
            </span>
          </div>
          {billing.cancel_at_period_end && isPaid && (
            <p className="auth-notice billing-inline-note" role="status">
              This subscription is set to cancel. You keep {quota.limits.name} access until{' '}
              {fmtDate(billing.current_period_end)}, then return to Free.
            </p>
          )}
          {billing.status === 'past_due' && isPaid && (
            <p className="auth-error billing-inline-note" role="alert">
              The last payment failed. Update your card in the billing portal to keep {quota.limits.name} access.
            </p>
          )}
          {!billing.billing_configured && (
            <p className="auth-notice billing-inline-note" role="status">
              <Info size={13} aria-hidden />{' '}
              <span>
                Card checkout is not connected on this deployment yet. The Free plan works end to end; set{' '}
                <code>PADDLE_API_KEY</code>, <code>PADDLE_WEBHOOK_SECRET</code>, <code>PADDLE_PRICE_PRO</code> and{' '}
                <code>PADDLE_PRICE_ULTRA</code> to sell Pro and Ultra.
              </span>
            </p>
          )}
        </div>
        <div className="billing-actions">
          {isPaid && canUsePortal ? (
            <PortalButton label="Manage subscription" />
          ) : isPaid ? (
            <p className="billing-action-note">
              {quota.limits.name} access is active on this account. Card billing is not connected on this deployment,
              so there is nothing to manage here yet.
            </p>
          ) : (
            <p className="billing-action-note">
              You are on Free — no card, no trial countdown. Upgrade only when you want more hearings, deeper evidence
              or exports.
            </p>
          )}
        </div>
      </section>

      {/* ── Plans ─────────────────────────────────────────────────────────── */}
      <section className="billing-plan-comparison" aria-label="Compare plans">
        <div className="billing-compare-title">
          <span>COMPARE PLANS</span>
          <p>Prices in USD · cancel any time · audits reset each billing period.</p>
        </div>
        <div className="billing-plans">
          {PLAN_ORDER.map((id: PlanId) => {
            const plan = PLANS[id];
            const isCurrent = id === currentPlan;
            const highlight = id === 'pro';
            const targetRank = PLAN_ORDER.indexOf(id);
            const currentRank = PLAN_ORDER.indexOf(currentPlan);
            const isUpgrade = targetRank > currentRank;

            let action: React.ReactNode;
            if (isCurrent) {
              action = (
                <div className="billing-action">
                  <span className="button button-secondary" aria-disabled="true">
                    <Check size={15} aria-hidden /> Current plan
                  </span>
                  {isPaid && canUsePortal && <PortalButton label="Manage in billing portal" />}
                </div>
              );
            } else if (id === 'free') {
              action = canUsePortal ? (
                <PortalButton label="Cancel in billing portal" />
              ) : (
                <div className="billing-action">
                  <span className="button button-secondary" aria-disabled="true">
                    Downgrade in billing portal
                  </span>
                  <small className="billing-action-note">Paid subscriptions are changed through the billing portal.</small>
                </div>
              );
            } else if (isUpgrade) {
              const label = `Upgrade to ${plan.name}`;
              action = billing.billing_configured ? (
                <CheckoutButton plan={id} label={label} className={highlight ? 'button' : 'button button-secondary'} />
              ) : (
                <div className="billing-action">
                  <span className={highlight ? 'button' : 'button button-secondary'} aria-disabled="true">
                    <Info size={15} aria-hidden /> {label}
                  </span>
                  <small className="billing-action-note">
                    Checkout opens once Paddle keys are configured on this deployment.
                  </small>
                </div>
              );
            } else if (isPaid && canUsePortal) {
              action = <PortalButton label={`Switch to ${plan.name} in portal`} />;
            } else {
              action = (
                <div className="billing-action">
                  <span className="button button-secondary" aria-disabled="true">
                    Switch to {plan.name} in billing portal
                  </span>
                  <small className="billing-action-note">
                    Plans are changed through the billing portal once card billing is connected.
                  </small>
                </div>
              );
            }

            return (
              <article key={id} className={`plan ${highlight ? 'plan-recommended' : ''}`}>
                {highlight && (
                  <span className="mark mark-warning plan-marker">Most picked</span>
                )}
                <span>{plan.priceMonthly === 0 ? 'FREE FOREVER' : `${formatPrice(plan.priceMonthly)} PER MONTH`}</span>
                <h2>
                  {plan.name}
                  <small>{isCurrent ? 'CURRENT' : plan.priceMonthly === 0 ? 'FOREVER' : '/ MO'}</small>
                </h2>
                <p>{plan.tagline}</p>
                <div className="plan-rule" />
                <ul>
                  {plan.highlights.map((h) => (
                    <li key={h}>
                      <Check size={14} aria-hidden /> {h}
                    </li>
                  ))}
                </ul>
                <div className="plan-facts">
                  <div>
                    <span>AUDITS / MO</span>
                    <b>{plan.auditsPerMonth}</b>
                  </div>
                  <div>
                    <span>ACTIVE CASES</span>
                    <b>{plan.maxActiveCases}</b>
                  </div>
                  <div>
                    <span>EVIDENCE CAP</span>
                    <b>{plan.maxEvidence}</b>
                  </div>
                  <div>
                    <span>CROSS-EXAM</span>
                    <b>{plan.debateRounds}</b>
                  </div>
                </div>
                {action}
              </article>
            );
          })}
        </div>
      </section>

      {/* ── Dev switcher ──────────────────────────────────────────────────── */}
      {billing.dev_billing && (
        <section className="billing-dev" aria-label="Developer plan switcher">
          <p className="document-subhead">Developer plan switcher</p>
          <p className="section-intro">
            Enabled only when <code>ALLOW_DEV_BILLING=true</code> outside production. Switch plans instantly to test
            quotas, exports and share links without a card. Never available in production.
          </p>
          <DevPlanSwitcher current={currentPlan} />
        </section>
      )}

      {/* ── Billing notes ──────────────────────────────────────────────────── */}
      <section className="billing-plan-comparison" aria-label="Billing notes">
        <div className="billing-compare-title">
          <span>BILLING NOTES</span>
        </div>
        <div className="sources-grid">
          <div className="source-card">
            <div className="source-card-head">
              <b>Receipts & invoices</b>
              <Mark tone="neutral">Paddle</Mark>
            </div>
            <p>
              Payments are processed by Paddle, our merchant of record. Receipts and tax invoices are emailed to your
              account address, and downloads are available in the billing portal.
            </p>
          </div>
          <div className="source-card">
            <div className="source-card-head">
              <b>What happens on upgrade</b>
              <Mark tone="support">Instant</Mark>
            </div>
            <p>
              Plan limits apply as soon as the payment webhook arrives, usually within seconds. New hearings use the
              new plan&rsquo;s evidence depth and debate rounds; sealed reports never change.
            </p>
          </div>
          <div className="source-card">
            <div className="source-card-head">
              <b>What happens on downgrade</b>
              <Mark tone="warning">Kept</Mark>
            </div>
            <p>
              If you cancel, paid access — including exports and share links — continues until the end of the period
              you paid for, then the account returns to Free. Existing reports stay readable.
            </p>
          </div>
        </div>
      </section>
      {isPaid && creditsBillingConfigured() && (
        <section className="billing-plan-comparison" aria-label="Extra hearing credits">
          <div className="billing-compare-title">
            <span>EXTRA HEARINGS</span>
            <p>Buy additional full hearings after your monthly allowance is used.</p>
          </div>
          <div className="billing-action">
            <CreditPackButton credits={3} label="Buy 3 extra hearings" />
            <CreditPackButton credits={10} label="Buy 10 extra hearings" />
          </div>
        </section>
      )}
    </div>
  );
}
