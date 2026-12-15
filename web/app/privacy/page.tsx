import type { Metadata } from "next";
import { LegalPageShell } from "@/app/_components/legal-page-shell";

export const metadata: Metadata = {
  title: "Privacy",
  description: "How Auditova handles information during its independently operated beta.",
  alternates: { canonical: "/privacy" },
};

export const revalidate = 60;

export default function PrivacyPage() {
  return (
    <LegalPageShell
      eyebrow="POLICY / PRIVACY"
      title="Privacy, stated plainly."
      summary="This notice explains what information Auditova may receive, why it is used, and the choices available to you during the beta."
    >
      <section>
        <span>01 / SCOPE</span>
        <h2>Who operates Auditova</h2>
        <p>
          Auditova is an early beta operated independently by an individual
          operator. References to &quot;Auditova,&quot; &quot;we,&quot; or &quot;us&quot; in this notice mean
          that operator. Questions and privacy requests can be sent to{" "}
          <a href="mailto:support@auditova.cloud">support@auditova.cloud</a>.
        </p>
      </section>
      <section>
        <span>02 / INFORMATION</span>
        <h2>Information we may receive</h2>
        <p>
          We receive information you choose to submit, such as your email
          address, waitlist use case, account details, case inputs, feedback, and
          support messages. The service and its infrastructure may also process
          basic technical information needed to operate and secure the beta,
          such as request timestamps, browser or device information, and network
          addresses.
        </p>
      </section>
      <section>
        <span>03 / USE</span>
        <h2>Why we use it</h2>
        <p>
          Information is used to provide and improve the beta, administer
          accounts and waitlist access, respond to support requests, understand
          product use, prevent abuse, and comply with applicable obligations.
          Waitlist email is sent only where you provide the consent requested by
          the form.
        </p>
      </section>
      <section>
        <span>04 / SHARING</span>
        <h2>Service providers and public material</h2>
        <p>
          Information may be processed by hosting, authentication, analytics,
          email, and other service providers that support Auditova. It may also
          be disclosed where required by law or needed to protect the service and
          its users. Auditova research can reference material already available
          on public sources; private case content is not made public merely by
          submitting it.
        </p>
      </section>
      <section>
        <span>05 / CONTROL</span>
        <h2>Your choices</h2>
        <p>
          You may ask to access, correct, or delete information associated with
          you, or withdraw waitlist email consent, by contacting{" "}
          <a href="mailto:support@auditova.cloud">support@auditova.cloud</a>. Some
          information may need to be retained for security, recordkeeping, or
          legal reasons. Rights vary by location.
        </p>
      </section>
      <section>
        <span>06 / CHANGES</span>
        <h2>Beta changes</h2>
        <p>
          This notice may change as the beta develops. Material revisions will
          be posted on this page with an updated effective date.
        </p>
        <p className="legal-effective">Effective: 29 September 2026</p>
      </section>
    </LegalPageShell>
  );
}
