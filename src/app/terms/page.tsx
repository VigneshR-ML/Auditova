import type { Metadata } from 'next';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';

export const metadata: Metadata = {
  title: 'Terms of service',
  description: 'The terms that apply when you use Auditova.',
};

const UPDATED = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

export default function TermsPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="container-narrow py-12 sm:py-16">
        <p className="docket text-brass-dark">Legal</p>
        <h1 className="mt-2 text-[2.2rem] leading-tight sm:text-[2.8rem]">Terms of service</h1>
        <p className="mt-2 text-sm text-ink-muted">Last updated: {UPDATED}</p>

        <div className="prose-court mt-8">
          <p>
            These terms govern your use of Auditova, an evidence-based idea evaluation service. By creating an account
            or using the service you agree to them. If you use Auditova for an organisation, you agree on its behalf.
          </p>

          <h2>1. What Auditova is — and is not</h2>
          <p>
            Auditova gathers publicly available evidence, scores an idea against a published rubric, stages an
            adversarial analysis and produces a cited verdict (BUILD, PIVOT or KILL) with a suggested test plan.
          </p>
          <p>
            <strong>It is decision support, not advice.</strong> Reports are not investment, financial, legal, tax or
            professional advice, and no fiduciary relationship arises from your use of the service. You are responsible
            for decisions you take based on a report, and for verifying anything that matters to you directly with the
            primary sources we link.
          </p>

          <h2>2. Accounts</h2>
          <ul>
            <li>You must provide accurate registration information and keep your credentials secure.</li>
            <li>You are responsible for activity under your account. Tell us promptly if you believe it has been compromised.</li>
            <li>You must be at least 16 years old (or the age of majority where you live) to use Auditova.</li>
          </ul>

          <h2>3. Your content</h2>
          <p>
            You keep ownership of the filings, notes and other content you submit. You grant us a limited licence to
            host, process and transmit that content only as needed to run the service for you — including sending
            search queries and evidence excerpts to the configured search and AI providers when those features are
            enabled.
          </p>
          <p>
            Reports generated for you may be used for your own internal and commercial purposes. If you enable a share
            link, you are responsible for who can see it.
          </p>

          <h2>4. Acceptable use</h2>
          <ul>
            <li>Do not use Auditova to break the law, infringe rights, or plan or carry out harm.</li>
            <li>Do not attempt to access other users’ accounts or data, probe or bypass rate limits, or disrupt the service.</li>
            <li>Do not use automated means to scrape or resell the service without a written agreement.</li>
            <li>Do not submit content you have no right to share, or use submitted links to target internal or private networks (our fetcher blocks them, and attempts may lead to suspension).</li>
          </ul>

          <h2>5. Plans, payment and cancellation</h2>
          <ul>
            <li>Free accounts include the limits shown on the Pricing page. Paid plans (Pro and Ultra) are billed monthly in advance through Paddle, our merchant of record, who handles payment, receipts and applicable taxes.</li>
            <li>Paid subscriptions renew automatically each billing period until cancelled. You can cancel or change plan in the Paddle billing portal linked from your Billing page.</li>
            <li>If you cancel, paid features remain available until the end of the period you already paid for, after which the account returns to Free.</li>
            <li>Plan limits (hearings per period, evidence depth, debate rounds, exports, share links) apply as described on the Pricing page. A hearing that fails or is cancelled is refunded automatically as an audit credit.</li>
            <li>Except where required by law, payments already made are non-refundable. We may change prices with advance notice; changes do not apply to a period you have already paid for.</li>
          </ul>

          <h2>6. Availability and third-party sources</h2>
          <p>
            The service depends on public APIs and optional third-party providers (search engines, LLM providers, Paddle,
            email, Google). Those can fail, rate-limit or change. We report source failures in each report and may
            modify or discontinue features, but we do not guarantee uninterrupted availability. Where a hearing cannot
            complete, your audit credit is refunded.
          </p>

          <h2>7. No warranty</h2>
          <p>
            Auditova is provided “as is” and “as available”. Public evidence can be incomplete, outdated or wrong, and a
            score is the output of a rubric — not a prediction. To the fullest extent permitted by law we disclaim all
            implied warranties, including fitness for a particular purpose and non-infringement.
          </p>

          <h2>8. Limitation of liability</h2>
          <p>
            To the fullest extent permitted by law, we are not liable for indirect, incidental, special, consequential
            or punitive damages, or for lost profits, revenue, data or opportunities, arising from your use of the
            service. Our total liability for any claim is limited to the amount you paid us for the service in the
            three months before the event giving rise to it (or USD 50 if you are on the Free plan). Nothing in these
            terms limits liability that cannot be limited by law.
          </p>

          <h2>9. Termination</h2>
          <p>
            You can stop using the service and delete your account at any time. We may suspend or close accounts that
            materially breach these terms or put the service or others at risk. Where reasonable, we will give notice
            and a chance to export your data.
          </p>

          <h2>10. Changes</h2>
          <p>
            We may update these terms as the product evolves. If a change is material we will give reasonable notice.
            Continuing to use the service after the effective date means you accept the updated terms.
          </p>

          <h2>11. Contact</h2>
          <p>
            Questions about these terms should be sent to the operator of the deployment where you created your
            account. Please have legal counsel review this document for your jurisdiction before relying on it in
            production.
          </p>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
