import type { Metadata } from "next";
import { LegalPageShell } from "@/app/_components/legal-page-shell";

export const metadata: Metadata = {
  title: "Terms",
  description: "Terms for using the independently operated Auditova beta.",
  alternates: { canonical: "/terms" },
};

export const revalidate = 60;

export default function TermsPage() {
  return (
    <LegalPageShell
      eyebrow="POLICY / TERMS"
      title="Terms for a careful beta."
      summary="These terms set expectations for access to Auditova while the product is being tested and refined."
    >
      <section>
        <span>01 / AGREEMENT</span>
        <h2>Using the beta</h2>
        <p>
          Auditova is an early beta operated independently by an individual
          operator. By accessing or using the service, you agree to these terms.
          If you do not agree, do not use the service. You must be legally able
          to enter this agreement in your location.
        </p>
      </section>
      <section>
        <span>02 / PURPOSE</span>
        <h2>Research, not a guarantee</h2>
        <p>
          Auditova organizes and analyzes evidence to support product and market
          decisions. Outputs may be incomplete, inaccurate, outdated, or based
          on limited public material. They are informational only and are not
          legal, financial, investment, or other professional advice. You remain
          responsible for decisions made using the service.
        </p>
      </section>
      <section>
        <span>03 / YOUR CONTENT</span>
        <h2>Inputs and permissions</h2>
        <p>
          You keep responsibility for information you submit. You grant
          Auditova permission to process that information only as needed to
          operate, secure, and improve the service. Do not submit material you do
          not have the right to use, secrets you do not want processed, or
          unlawful content.
        </p>
      </section>
      <section>
        <span>04 / ACCEPTABLE USE</span>
        <h2>Use the service responsibly</h2>
        <p>
          You may not misuse the service, interfere with its operation, attempt
          unauthorized access, evade usage or security controls, use outputs to
          violate another person&apos;s rights, or use Auditova for unlawful or
          harmful activity. Access may be limited or suspended to protect the
          beta or other users.
        </p>
      </section>
      <section>
        <span>05 / AVAILABILITY</span>
        <h2>The beta will change</h2>
        <p>
          Features, limits, access, and availability may change during the beta.
          The service is provided on an &quot;as is&quot; and &quot;as available&quot; basis to the
          extent permitted by law, without a promise that it will be uninterrupted
          or error-free. Paid plans shown publicly are not generally available
          unless Auditova expressly offers checkout to you.
        </p>
      </section>
      <section>
        <span>06 / RESPONSIBILITY</span>
        <h2>Limits and contact</h2>
        <p>
          To the extent permitted by law, the operator is not responsible for
          indirect, incidental, special, consequential, or lost-opportunity
          damages arising from use of the beta. Nothing in these terms excludes
          rights or liability that cannot legally be excluded. Questions can be
          sent to <a href="mailto:support@auditova.cloud">support@auditova.cloud</a>.
        </p>
        <p className="legal-effective">Effective: 29 September 2026</p>
      </section>
    </LegalPageShell>
  );
}
