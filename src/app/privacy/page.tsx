import type { Metadata } from 'next';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';

export const metadata: Metadata = {
  title: 'Privacy policy',
  description: 'How Auditova collects, uses, shares and deletes your data.',
};

const UPDATED = new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

export default function PrivacyPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="container-narrow py-12 sm:py-16">
        <p className="docket text-brass-dark">Legal</p>
        <h1 className="mt-2 text-[2.2rem] leading-tight sm:text-[2.8rem]">Privacy policy</h1>
        <p className="mt-2 text-sm text-ink-muted">Last updated: {UPDATED}</p>

        <div className="prose-court mt-8">
          <p>
            Auditova helps founders evaluate startup ideas against public evidence. This policy explains what we collect,
            why, who processes it on our behalf, and how you can get it back or delete it. We keep it short because we
            collect little.
          </p>

          <h2>1. What we collect</h2>
          <ul>
            <li>
              <strong>Account data:</strong> your name, email address, a hashed password (scrypt) if you sign up with
              email, your Google account identifier if you use Google sign-in, and the time your email was verified.
            </li>
            <li>
              <strong>Idea filings:</strong> the case title, one-liner, description, customer, business model, price
              point, stage, geography, founder advantage, links you submit and private notes.
            </li>
            <li>
              <strong>Hearing records:</strong> evidence documents retrieved from public sources (URL, title, snippet,
              excerpt, retrieval time and content hash), generated reports, debate transcripts, scores, citations, and
              the usage ledger (which hearings you started, refunds, and similar events).
            </li>
            <li>
              <strong>Billing state:</strong> your plan, subscription status, current period and Paddle customer and
              subscription identifiers. Card details are entered on Paddle’s hosted checkout and are never sent to or
              stored by Auditova.
            </li>
            <li>
              <strong>Cookies:</strong> one httpOnly session cookie (<span className="mono">auditova_session</span>) to
              keep you signed in, and a short-lived httpOnly state cookie during Google sign-in. We do not use
              advertising or analytics cookies.
            </li>
            <li>
              <strong>Technical logs:</strong> IP address and user agent for rate limiting and abuse prevention, and
              server error logs that may include request metadata.
            </li>
          </ul>

          <h2>2. How we use it</h2>
          <ul>
            <li>To run hearings: your filing is sent to the configured search providers and, if the deployment uses an LLM, to the configured model provider solely to produce that hearing’s report.</li>
            <li>To operate your account, enforce plan limits and process payments.</li>
            <li>To send transactional emails you trigger (verification, password reset, “your verdict is ready”) through our email provider, or write them to an internal outbox when no provider is configured.</li>
            <li>To keep the service secure, debug failures and prevent abuse.</li>
          </ul>
          <p>We do not sell your data, and we do not use your filings or reports to train models.</p>

          <h2>3. Who processes data on our behalf</h2>
          <p>
            Depending on how this deployment is configured, data may be shared with the following categories of
            processors, only as needed to provide the service:
          </p>
          <ul>
            <li><strong>Hosting and database:</strong> the infrastructure provider running the application and its Postgres database.</li>
            <li><strong>Public source APIs:</strong> Hacker News (Algolia), GitHub, Wikipedia, arXiv, Product Hunt and any public URLs you attach — requests contain search terms, not your identity.</li>
            <li><strong>Optional search providers (if configured):</strong> Exa, Tavily, Brave or Serper receive search queries derived from your filing.</li>
            <li><strong>Optional LLM provider (if configured):</strong> the selected provider receives the filing and retrieved evidence excerpts to generate the report. The report names the engine used.</li>
            <li><strong>Paddle:</strong> merchant of record for paid plans, handling checkout, payment, receipts and tax.</li>
            <li><strong>Resend (if configured):</strong> delivery of transactional email.</li>
            <li><strong>Google (if you choose Google sign-in):</strong> authentication and email verification.</li>
          </ul>

          <h2>4. Public sources and share links</h2>
          <p>
            Hearings retrieve publicly available documents. A report may quote them and link to them. Reports are
            private to your account by default. If you enable a read-only share link, anyone with that link can read the
            report (it does not reveal your email or account details). You can turn a share link off at any time; the
            link then stops working immediately.
          </p>

          <h2>5. Retention and deletion</h2>
          <p>
            We keep account and hearing data while your account exists. You can download a JSON copy of your account
            data and delete your account at any time from Settings. Deleting your account removes your cases, hearings,
            reports, evidence dossiers, sessions and usage records, and invalidates all share links. Share links,
            sessions and rate-limit entries may remain briefly in backups or operational logs before expiring. If you
            have an active paid subscription, cancel it in the billing portal before deleting your account; we may
            refuse deletion while a subscription is still billed through Paddle.
          </p>

          <h2>6. Security</h2>
          <p>
            Passwords are hashed with scrypt. Session tokens are random 256-bit values stored only as SHA-256 hashes; the
            cookie is httpOnly, SameSite=Lax and Secure in production. Database queries are parameterised. Submitted
            links are fetched through an SSRF-safe fetcher. No system is perfectly secure, so use a unique password.
          </p>

          <h2>7. Your rights</h2>
          <p>
            Subject to your jurisdiction, you may request access, correction, export or deletion of your personal data,
            and object to or restrict certain processing. The export and delete controls in Settings cover most
            requests instantly. For anything else, contact the operator of this deployment using the address on the
            site where you signed up.
          </p>

          <h2>8. Changes</h2>
          <p>
            We may update this policy as the product changes. Material changes will be announced in the product or by
            email before they take effect.
          </p>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
