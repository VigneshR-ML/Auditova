import Link from 'next/link';
import { ArrowRight, Check, ChevronDown } from 'lucide-react';
import type { Metadata } from 'next';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { PLANS, PLAN_ORDER, formatPrice, type PlanLimits } from '@/lib/plans';
import { Mark } from '@/components/report/Section';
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

const NOTES = [
  {
    span: '01 / A HEARING',
    p: 'Live public evidence gathering, the full scorecard, the adversarial debate and a cited verdict — on every plan, including Free.',
  },
  {
    span: '02 / AN AUDIT CREDIT',
    p: 'Charged when a hearing starts and refunded automatically if it fails or is cancelled. Nothing is charged for a report that was not sealed.',
  },
  {
    span: '03 / A NEW VERSION',
    p: 'Re-running a hearing after editing a case creates a new immutable version. Earlier sealed reports are never silently edited.',
  },
];

export default function PricingPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="public-page pricing-page">
        <section className="page-intro">
          <span className="figure-label">PRICING / 01</span>
          <h1>Limits should be as clear as the evidence.</h1>
          <p>
            Every plan gets the full courtroom: live public evidence, all 14 weighted dimensions, opening statements,
            the citation-faithfulness guard and a cited verdict. Paid plans add more hearings, deeper evidence
            dossiers, more cross-examination and the tools to share and verify the record.
          </p>
        </section>

        <section className="plan-grid">
          {PLAN_ORDER.map((id: PlanId) => {
            const plan = PLANS[id];
            const recommended = id === 'pro';
            return (
              <article key={id} className={recommended ? 'plan plan-recommended' : 'plan'}>
                {recommended && (
                  <Mark tone="research" className="plan-marker">
                    Recommended
                  </Mark>
                )}
                <span>{plan.name.toUpperCase()}</span>
                <h2>
                  {formatPrice(plan.priceMonthly)}
                  <small>{plan.priceMonthly === 0 ? ' FOREVER' : ' / MO'}</small>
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
                <dl className="plan-limits">
                  <div>
                    <dt>Audits / mo</dt>
                    <dd>{plan.auditsPerMonth}</dd>
                  </div>
                  <div>
                    <dt>Active cases</dt>
                    <dd>{plan.maxActiveCases}</dd>
                  </div>
                  <div>
                    <dt>Evidence cap</dt>
                    <dd>{plan.maxEvidence}</dd>
                  </div>
                  <div>
                    <dt>Cross-exam</dt>
                    <dd>{plan.debateRounds} round{plan.debateRounds === 1 ? '' : 's'}</dd>
                  </div>
                </dl>
                <Link
                  href="/signup"
                  className={recommended ? 'button' : 'button button-secondary'}
                >
                  {id === 'free' ? 'Start free' : `Choose ${plan.name}`} <ArrowRight size={15} aria-hidden />
                </Link>
                <small className="plan-cta-note">
                  {id === 'free'
                    ? 'Create an account and file an idea in under two minutes.'
                    : 'Card checkout opens when billing is configured on the deployment.'}
                </small>
              </article>
            );
          })}
        </section>

        <section className="pricing-table-wrap">
          <div className="pricing-table-head">
            <h2>Every capability, stated.</h2>
            <span>Usage is checked before collection. No surprise overages, no hidden caps.</span>
          </div>
          <table className="pricing-table">
            <thead>
              <tr>
                <th>CAPABILITY</th>
                <th>FREE</th>
                <th>PRO</th>
                <th>ULTRA</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row.label}>
                  <td>
                    <strong>{row.label}</strong>
                  </td>
                  <td>{row.value(PLANS.free)}</td>
                  <td>{row.value(PLANS.pro)}</td>
                  <td>{row.value(PLANS.ultra)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="pricing-notes">
          {NOTES.map((note) => (
            <article key={note.span}>
              <span>{note.span}</span>
              <p>{note.p}</p>
            </article>
          ))}
        </section>

        <section className="faq-section">
          <div className="section-heading">
            <div>
              <span className="figure-label">FAQ</span>
              <h2>Questions founders actually ask.</h2>
            </div>
          </div>
          {FAQS.map((f) => (
            <details key={f.q}>
              <summary>
                {f.q}
                <ChevronDown size={17} aria-hidden />
              </summary>
              <p>{f.a}</p>
            </details>
          ))}
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
