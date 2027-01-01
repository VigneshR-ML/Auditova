import Link from 'next/link';
import { ArrowRight, Check, ChevronDown, Minus, ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { PLANS, PLAN_ORDER, formatPrice, type PlanLimits } from '@/lib/plans';
import type { PlanId } from '@/lib/types';

export const metadata: Metadata = {
  title: 'Pricing',
  description:
    'Auditova pricing: Free (3 hearings a month), Pro ($29/month) for deeper evidence, exports and share links, Ultra ($99/month) for maximum depth and a priority queue.',
};

const ROWS: { label: string; value: (p: PlanLimits) => string }[] = [
  { label: 'Hearings (audits) per month', value: (p) => String(p.auditsPerMonth) },
  { label: 'Active cases at once', value: (p) => String(p.maxActiveCases) },
  { label: 'Evidence documents kept per hearing', value: (p) => `up to ${p.maxEvidence}` },
  { label: 'Search queries per hearing', value: (p) => `up to ${p.queries}` },
  { label: 'Opening statements (prosecution + defense)', value: () => 'Included' },
  { label: 'Cross-examination rounds', value: (p) => String(p.debateRounds) },
  { label: '14-dimension weighted scorecard', value: () => 'Included' },
  { label: 'Citation-faithfulness guard & 30-point cap', value: () => 'Included' },
  { label: 'Verifiable Evidence Envelope (JSON)', value: (p) => (p.exports ? 'Included' : '—') },
  { label: 'Claims CSV export', value: (p) => (p.exports ? 'Included' : '—') },
  { label: 'Read-only share links', value: (p) => (p.shareLinks ? 'Included' : '—') },
  { label: 'Priority hearing queue', value: (p) => (p.priority ? 'Included' : '—') },
  { label: 'Links per filing', value: (p) => `up to ${p.maxLinks}` },
  { label: 'Private notes per case', value: (p) => `${p.notesLimit.toLocaleString('en-US')} characters` },
];

const FAQS = [
  {
    q: 'What counts as an audit?',
    a: 'One hearing on one case, charged when the hearing starts. Re-running a hearing after you edit a case counts as a new audit; each hearing is versioned so earlier sealed reports stay on record.',
  },
  {
    q: 'What happens if a hearing fails or I cancel it?',
    a: 'The audit credit is refunded automatically — once, even if the failure happens mid-pipeline. You never pay for a report that was not sealed.',
  },
  {
    q: 'When do my audits reset?',
    a: 'On paid plans, at the start of each billing period. On Free, at the start of each calendar month (UTC). The dashboard shows how many hearings you have left and when the period resets.',
  },
  {
    q: 'How do I upgrade, downgrade or cancel?',
    a: 'Upgrades open a secure Paddle checkout. Managing or cancelling a paid plan happens in the Paddle billing portal, linked from your Billing page. If you cancel, you keep paid access until the end of the period you already paid for.',
  },
  {
    q: 'Is there a free trial for Pro or Ultra?',
    a: 'No trial is required because Free is genuinely usable: 3 full hearings a month with the complete 14-dimension scorecard, adversarial opening statements and the citation guard. Upgrade only when you want deeper evidence, more rounds, exports or share links.',
  },
];

export default function PricingPage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <section className="container-page pb-10 pt-14 sm:pt-20">
          <div className="max-w-2xl">
            <p className="docket text-brass-dark">Pricing</p>
            <h1 className="mt-3 text-[2.4rem] leading-[1.02] sm:text-[3.3rem]">Pay for depth, not for verdicts.</h1>
            <p className="mt-5 text-[17px] leading-relaxed text-ink-soft">
              Every plan gets the full courtroom: live public evidence, all 14 weighted dimensions, opening statements,
              the citation-faithfulness guard and a cited verdict. Paid plans add more hearings, deeper evidence
              dossiers, more cross-examination and the tools to share and verify the record.
            </p>
          </div>
        </section>

        <section className="container-page">
          <div className="grid gap-4 lg:grid-cols-3">
            {PLAN_ORDER.map((id: PlanId) => {
              const plan = PLANS[id];
              const featured = id === 'pro';
              return (
                <article
                  key={id}
                  className={`relative flex flex-col rounded-[6px] border bg-parchment-light p-6 sm:p-7 ${
                    featured ? 'border-oxblood/45 shadow-lift' : 'border-rule shadow-card'
                  }`}
                >
                  {featured && (
                    <span className="absolute -top-2.5 left-6 rounded-full bg-oxblood px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-parchment-light">
                      Most popular
                    </span>
                  )}
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="font-display text-[1.6rem]">{plan.name}</h2>
                    {id === 'free' && <span className="pill">No card</span>}
                  </div>
                  <p className="mt-1 text-sm text-ink-muted">{plan.tagline}</p>
                  <p className="mt-5 flex items-baseline gap-1.5">
                    <span className="font-display text-[3rem] font-semibold leading-none">{formatPrice(plan.priceMonthly)}</span>
                    <span className="text-sm text-ink-muted">{plan.priceMonthly === 0 ? 'forever' : 'USD / month'}</span>
                  </p>
                  <ul className="mt-6 flex-1 space-y-2.5 border-t border-rule pt-5">
                    {plan.highlights.map((h) => (
                      <li key={h} className="flex items-start gap-2.5 text-sm leading-snug text-ink-soft">
                        <Check className="mt-0.5 h-4 w-4 shrink-0 text-forest" aria-hidden />
                        {h}
                      </li>
                    ))}
                  </ul>
                  <div className="mt-7">
                    <Link href="/signup" className={`btn w-full ${featured ? 'btn-primary' : id === 'free' ? 'btn-dark' : 'btn-outline'}`}>
                      {id === 'free' ? 'Start free' : `Get started with ${plan.name}`}
                      <ArrowRight className="h-4 w-4" aria-hidden />
                    </Link>
                    <p className="mt-2.5 text-center text-[11px] leading-relaxed text-ink-muted">
                      {id === 'free'
                        ? 'Create an account and file an idea in under two minutes.'
                        : 'Create an account, then pick a plan from Billing. Card checkout opens when billing is configured.'}
                    </p>
                  </div>
                </article>
              );
            })}
          </div>
          <p className="mt-4 flex items-start gap-2 text-xs leading-relaxed text-ink-muted">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-forest" aria-hidden />
            Failed or cancelled hearings are refunded automatically. Prices are shown in USD; Paddle, our merchant of
            record, handles payment, receipts and applicable taxes.
          </p>
        </section>

        {/* Comparison table */}
        <section className="container-page mt-16 sm:mt-20">
          <p className="docket text-brass-dark">Compare plans</p>
          <h2 className="mt-2 text-[1.8rem] leading-tight sm:text-[2.2rem]">What changes between plans.</h2>

          <div className="card mt-6 overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule bg-parchment/60">
                  <th scope="col" className="docket-sm px-5 py-3.5 font-semibold text-ink-muted">
                    Feature
                  </th>
                  {PLAN_ORDER.map((id) => (
                    <th key={id} scope="col" className="px-5 py-3.5 text-center">
                      <span className="font-display text-[1.05rem] font-semibold text-ink">{PLANS[id].name}</span>
                      <span className="mono mt-0.5 block text-[11px] font-normal text-ink-muted">
                        {formatPrice(PLANS[id].priceMonthly)}
                        {PLANS[id].priceMonthly > 0 ? '/mo' : ''}
                      </span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row.label} className="border-b border-rule last:border-b-0">
                    <th scope="row" className="px-5 py-3 text-left font-normal text-ink-soft">
                      {row.label}
                    </th>
                    {PLAN_ORDER.map((id) => {
                      const value = row.value(PLANS[id]);
                      return (
                        <td key={id} className="px-5 py-3 text-center">
                          {value === 'Included' ? (
                            <span className="inline-flex items-center gap-1.5 font-medium text-forest">
                              <Check className="h-4 w-4" aria-hidden />
                              <span className="sr-only">Included</span>
                            </span>
                          ) : value === '—' ? (
                            <span className="inline-flex items-center text-ink-muted" title="Not included">
                              <Minus className="h-4 w-4" aria-hidden />
                              <span className="sr-only">Not included</span>
                            </span>
                          ) : (
                            <span className="text-ink">{value}</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* FAQ */}
        <section className="container-narrow mt-16 sm:mt-20">
          <p className="docket text-brass-dark">Billing questions</p>
          <h2 className="mt-2 text-[1.8rem] leading-tight sm:text-[2.2rem]">Before you enter a card.</h2>
          <div className="mt-6 space-y-2.5">
            {FAQS.map((f) => (
              <details key={f.q} className="group card-flat overflow-hidden">
                <summary className="flex cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left">
                  <span className="font-display text-[1.1rem] font-semibold leading-snug text-ink">{f.q}</span>
                  <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" aria-hidden />
                </summary>
                <p className="border-t border-rule px-5 py-4 text-sm leading-relaxed text-ink-soft">{f.a}</p>
              </details>
            ))}
          </div>

          <div className="mt-10 flex flex-col items-center gap-3 rounded-[6px] border border-rule bg-parchment-light p-7 text-center">
            <p className="font-display text-[1.5rem] leading-snug">Still deciding? Put a real idea on the stand for free.</p>
            <p className="max-w-lg text-sm leading-relaxed text-ink-muted">
              Three hearings a month, no card, and a sealed report you can read end to end before you pay anything.
            </p>
            <div className="mt-2 flex flex-wrap justify-center gap-3">
              <Link href="/signup" className="btn btn-primary">
                File an idea — free <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              <Link href="/sample" className="btn btn-outline">
                Read the sample docket
              </Link>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
