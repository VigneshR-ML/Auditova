import { redirect } from 'next/navigation';
import {
  Check,
  CircleAlert,
  CreditCard,
  FileJson,
  Info,
  Layers,
  Receipt,
  ShieldCheck,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { getQuotaSnapshot } from '@/lib/usage';
import { PLANS, PLAN_ORDER, formatPrice } from '@/lib/plans';
import { CheckoutButton, DevPlanSwitcher, PortalButton } from '@/components/app/BillingActions';
import { fmtDate } from '@/components/report/Section';
import type { PlanId } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Plan & billing' };

const STATUS_FALLBACK = { label: 'Active', cls: 'border-forest/30 bg-forest/[0.07] text-forest' };
const STATUS_UI: Record<string, { label: string; cls: string }> = {
  active: STATUS_FALLBACK,
  trialing: { label: 'Trial', cls: 'border-forest/30 bg-forest/[0.07] text-forest' },
  past_due: { label: 'Payment past due', cls: 'border-oxblood/30 bg-oxblood/[0.07] text-oxblood' },
  canceled: { label: 'Cancelled', cls: 'border-brass/40 bg-brass/[0.08] text-brass-dark' },
  paused: { label: 'Paused', cls: 'border-ink/20 bg-ink/[0.04] text-ink-muted' },
};

export default async function BillingPage() {
  const session = await getCurrentSession();
  if (!session) redirect('/login');
  const quota = await getQuotaSnapshot(session.user.id);
  const billing = quota.billing;
  const currentPlan = quota.plan;
  const statusUi = STATUS_UI[billing.status] ?? STATUS_FALLBACK;
  const usedPct = quota.auditsLimit > 0 ? Math.min(100, Math.round((quota.auditsUsed / quota.auditsLimit) * 100)) : 0;
  const isPaid = currentPlan !== 'free';
  const canUsePortal = billing.billing_configured && billing.has_billing_account;

  return (
    <div className="container-page max-w-5xl py-8 sm:py-11">
      <header>
        <p className="docket text-brass-dark">Plan &amp; billing</p>
        <h1 className="mt-1.5 text-[2rem] leading-tight sm:text-[2.4rem]">Your plan, usage and billing.</h1>
        <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-ink-soft">
          Plans scale the depth of the hearing — more evidence, more cross-examination rounds and, on paid plans,
          exports and share links.
        </p>
      </header>

      {/* Current plan */}
      <section className="card mt-7 overflow-hidden" aria-label="Current plan and usage">
        <div className="grid gap-px bg-rule lg:grid-cols-[1.1fr_1fr]">
          <div className="bg-parchment-light p-5 sm:p-7">
            <div className="flex flex-wrap items-center gap-2">
              <span className="docket text-brass-dark">Current plan</span>
              {isPaid ? (
                <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusUi.cls}`}>
                  {statusUi.label}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-rule bg-parchment px-2.5 py-0.5 text-[11px] font-semibold text-ink-muted">
                  No card on file
                </span>
              )}
            </div>
            <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="font-display text-[2.2rem] font-semibold leading-none">{quota.limits.name}</h2>
              <span className="text-ink-muted">
                {quota.limits.priceMonthly === 0 ? 'Free forever' : `${formatPrice(quota.limits.priceMonthly)} / month`}
              </span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">{quota.limits.tagline}</p>

            <dl className="mt-5 space-y-2.5 border-t border-rule pt-4 text-sm">
              {isPaid && billing.current_period_end && (
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-ink-muted">{billing.cancel_at_period_end ? 'Access ends' : 'Renews'}</dt>
                  <dd className="font-medium text-ink">{fmtDate(billing.current_period_end)}</dd>
                </div>
              )}
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-muted">Audits this period</dt>
                <dd className="font-medium text-ink">
                  {quota.auditsUsed} used · {quota.auditsLimit} included
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-muted">Period resets</dt>
                <dd className="font-medium text-ink">{fmtDate(quota.periodEnd)}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-ink-muted">Active cases</dt>
                <dd className="font-medium text-ink">
                  {quota.activeCases} of {quota.maxActiveCases}
                </dd>
              </div>
            </dl>

            <div className="bar-track mt-4" role="presentation">
              <div className={`h-full rounded-full ${usedPct >= 100 ? 'bg-oxblood' : 'bg-brass'}`} style={{ width: `${Math.max(2, usedPct)}%` }} />
            </div>

            {billing.cancel_at_period_end && isPaid && (
              <p className="mt-4 flex items-start gap-2 rounded-[3px] border border-brass/40 bg-brass/[0.08] p-3 text-xs leading-relaxed text-ink-soft">
                <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brass-dark" aria-hidden />
                This subscription is set to cancel. You keep {quota.limits.name} access until {fmtDate(billing.current_period_end)}, then return to Free.
              </p>
            )}
            {billing.status === 'past_due' && isPaid && (
              <p className="mt-4 flex items-start gap-2 rounded-[3px] border border-oxblood/30 bg-oxblood/[0.06] p-3 text-xs leading-relaxed text-oxblood">
                <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
                The last payment failed. Update your card in the billing portal to keep {quota.limits.name} access.
              </p>
            )}

            <div className="mt-5">
              {isPaid && canUsePortal ? (
                <PortalButton label="Manage subscription" />
              ) : isPaid ? (
                <p className="text-xs leading-relaxed text-ink-muted">
                  {quota.limits.name} access is active on this account. Card billing is not connected on this
                  deployment, so there is nothing to manage here yet.
                </p>
              ) : (
                <p className="flex items-start gap-1.5 text-xs leading-relaxed text-ink-muted">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-forest" aria-hidden />
                  You are on Free — no card, no trial countdown. Upgrade only when you want more hearings, deeper evidence
                  or exports.
                </p>
              )}
            </div>
          </div>

          <div className="bg-parchment-light p-5 sm:p-7">
            <p className="docket text-brass-dark">What your plan includes</p>
            <ul className="mt-4 grid gap-2.5">
              {quota.limits.highlights.map((h) => (
                <li key={h} className="flex items-start gap-2.5 text-sm leading-snug text-ink-soft">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-forest" aria-hidden />
                  {h}
                </li>
              ))}
            </ul>
            <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-rule pt-4 text-xs">
              <div className="rounded-[3px] border border-rule bg-parchment/60 p-3">
                <dt className="docket-sm text-ink-muted">Exports</dt>
                <dd className={`mt-1 font-semibold ${quota.limits.exports ? 'text-forest' : 'text-ink-muted'}`}>
                  {quota.limits.exports ? 'Evidence Envelope + CSV' : 'Not included'}
                </dd>
              </div>
              <div className="rounded-[3px] border border-rule bg-parchment/60 p-3">
                <dt className="docket-sm text-ink-muted">Share links</dt>
                <dd className={`mt-1 font-semibold ${quota.limits.shareLinks ? 'text-forest' : 'text-ink-muted'}`}>
                  {quota.limits.shareLinks ? 'Read-only links' : 'Not included'}
                </dd>
              </div>
              <div className="rounded-[3px] border border-rule bg-parchment/60 p-3">
                <dt className="docket-sm text-ink-muted">Evidence depth</dt>
                <dd className="mt-1 font-semibold text-ink">up to {quota.limits.maxEvidence} docs</dd>
              </div>
              <div className="rounded-[3px] border border-rule bg-parchment/60 p-3">
                <dt className="docket-sm text-ink-muted">Cross-examination</dt>
                <dd className="mt-1 font-semibold text-ink">
                  {quota.limits.debateRounds} round{quota.limits.debateRounds === 1 ? '' : 's'}
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      {!billing.billing_configured && (
        <div className="mt-5 flex items-start gap-3 rounded-[4px] border border-rule bg-parchment-light p-4 text-sm leading-relaxed text-ink-soft">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-brass-dark" aria-hidden />
          <div>
            <p className="font-semibold text-ink">Card checkout is not connected on this deployment yet.</p>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              The Free plan works end to end. To sell Pro and Ultra, the deployment owner needs to set{' '}
              <span className="mono">PADDLE_API_KEY</span>, <span className="mono">PADDLE_WEBHOOK_SECRET</span>,{' '}
              <span className="mono">PADDLE_PRICE_PRO</span> and <span className="mono">PADDLE_PRICE_ULTRA</span> (and point
              a Paddle webhook at <span className="mono">/api/billing/webhook</span>).
              {billing.dev_billing ? ' Until then you can switch plans locally with the developer switcher below.' : ''}
            </p>
          </div>
        </div>
      )}

      {/* Plans */}
      <section className="mt-10" aria-labelledby="plans-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="docket text-brass-dark">Plans</p>
            <h2 id="plans-heading" className="mt-1 font-display text-[1.6rem] leading-tight">
              Choose how hard to cross-examine an idea.
            </h2>
          </div>
          <p className="text-xs text-ink-muted">Prices in USD · Cancel any time · Audits reset each billing period</p>
        </div>

        <div className="mt-5 grid gap-4 lg:grid-cols-3">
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
                <div className="space-y-2">
                  <span className="btn btn-outline w-full" aria-disabled="true">
                    <Check className="h-4 w-4 text-forest" aria-hidden /> Current plan
                  </span>
                  {isPaid && canUsePortal && <PortalButton label="Manage in billing portal" className="btn-outline" />}
                </div>
              );
            } else if (id === 'free') {
              action = canUsePortal ? (
                <PortalButton label="Cancel in billing portal" />
              ) : (
                <div>
                  <span className="btn btn-outline w-full" aria-disabled="true">
                    Downgrade in billing portal
                  </span>
                  <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">Paid subscriptions are changed through the billing portal.</p>
                </div>
              );
            } else if (isUpgrade) {
              const label = `Upgrade to ${plan.name}`;
              action = billing.billing_configured ? (
                <CheckoutButton plan={id} label={label} className={highlight ? 'btn-primary' : 'btn-dark'} />
              ) : (
                <div>
                  <span className={`btn w-full ${highlight ? 'btn-primary' : 'btn-dark'}`} aria-disabled="true">
                    <CreditCard className="h-4 w-4" aria-hidden /> {label}
                  </span>
                  <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">Checkout opens once Paddle keys are configured on this deployment.</p>
                </div>
              );
            } else if (isPaid && canUsePortal) {
              action = <PortalButton label={`Switch to ${plan.name} in portal`} />;
            } else {
              action = (
                <div>
                  <span className="btn btn-outline w-full" aria-disabled="true">
                    Switch to {plan.name} in billing portal
                  </span>
                  <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">
                    Plans are changed through the billing portal once card billing is connected.
                  </p>
                </div>
              );
            }

            return (
              <article
                key={id}
                className={`relative flex flex-col rounded-[5px] border bg-parchment-light p-5 sm:p-6 ${
                  highlight ? 'border-oxblood/40 shadow-lift' : 'border-rule shadow-card'
                }`}
              >
                {highlight && (
                  <span className="absolute -top-2.5 left-5 inline-flex items-center gap-1 rounded-full bg-oxblood px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-parchment-light">
                    <Sparkles className="h-3 w-3" aria-hidden /> Most founders pick this
                  </span>
                )}
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="font-display text-[1.35rem]">{plan.name}</h3>
                  {isCurrent && <span className="pill border-forest/30 bg-forest/[0.07] text-forest">Current</span>}
                </div>
                <p className="mt-1 text-sm text-ink-muted">{plan.tagline}</p>
                <p className="mt-4 flex items-baseline gap-1.5">
                  <span className="font-display text-[2.4rem] font-semibold leading-none">{formatPrice(plan.priceMonthly)}</span>
                  <span className="text-sm text-ink-muted">{plan.priceMonthly === 0 ? 'forever' : '/ month'}</span>
                </p>

                <ul className="mt-5 flex-1 space-y-2.5 border-t border-rule pt-4">
                  {plan.highlights.map((h) => (
                    <li key={h} className="flex items-start gap-2.5 text-sm leading-snug text-ink-soft">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-forest" aria-hidden />
                      {h}
                    </li>
                  ))}
                </ul>

                <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-rule pt-4 text-[11px] text-ink-muted">
                  <div className="flex justify-between gap-2">
                    <dt>Audits / mo</dt>
                    <dd className="mono font-semibold text-ink">{plan.auditsPerMonth}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>Active cases</dt>
                    <dd className="mono font-semibold text-ink">{plan.maxActiveCases}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>Evidence cap</dt>
                    <dd className="mono font-semibold text-ink">{plan.maxEvidence}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>Cross-exam</dt>
                    <dd className="mono font-semibold text-ink">{plan.debateRounds} round{plan.debateRounds === 1 ? '' : 's'}</dd>
                  </div>
                </dl>

                <div className="mt-5">{action}</div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Dev switcher */}
      {billing.dev_billing && (
        <section className="mt-8 rounded-[4px] border border-dashed border-brass/60 bg-brass/[0.05] p-5">
          <div className="flex items-start gap-2.5">
            <Wrench className="mt-0.5 h-4 w-4 shrink-0 text-brass-dark" aria-hidden />
            <div>
              <p className="font-semibold text-ink">Developer plan switcher</p>
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                Enabled only when <span className="mono">ALLOW_DEV_BILLING=true</span> outside production. Switch plans
                instantly to test quotas, exports and share links without a card. Never available in production.
              </p>
            </div>
          </div>
          <div className="mt-4">
            <DevPlanSwitcher current={currentPlan} />
          </div>
        </section>
      )}

      {/* Billing notes */}
      <section className="mt-8 grid gap-4 sm:grid-cols-3" aria-label="Billing notes">
        <div className="card-flat p-4">
          <Receipt className="h-4 w-4 text-brass-dark" aria-hidden />
          <p className="mt-2.5 text-sm font-semibold">Receipts &amp; invoices</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            Payments are processed by Paddle, our merchant of record. Receipts and tax invoices are emailed to your
            account address, and downloads are available in the billing portal.
          </p>
        </div>
        <div className="card-flat p-4">
          <Layers className="h-4 w-4 text-brass-dark" aria-hidden />
          <p className="mt-2.5 text-sm font-semibold">What happens on upgrade</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            Plan limits apply as soon as the payment webhook arrives, usually within seconds. New hearings use the new
            plan&apos;s evidence depth and debate rounds; sealed reports never change.
          </p>
        </div>
        <div className="card-flat p-4">
          <FileJson className="h-4 w-4 text-brass-dark" aria-hidden />
          <p className="mt-2.5 text-sm font-semibold">What happens on downgrade</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            If you cancel, paid access — including exports and share links — continues until the end of the period you
            paid for, then the account returns to Free. Existing reports stay readable.
          </p>
        </div>
      </section>
    </div>
  );
}
