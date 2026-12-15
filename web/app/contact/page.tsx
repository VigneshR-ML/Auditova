import type { Metadata } from "next";
import { LegalPageShell } from "@/app/_components/legal-page-shell";

export const metadata: Metadata = {
  title: "Contact",
  description: "Contact the individual operator of the Auditova beta.",
  alternates: { canonical: "/contact" },
};

export const revalidate = 60;

export default function ContactPage() {
  return (
    <LegalPageShell
      eyebrow="PUBLIC RECORD / CONTACT"
      title="One address. A direct reply."
      summary="Auditova is an independently operated beta. Product, access, privacy, and support questions all begin in the same place."
    >
      <section>
        <span>01 / EMAIL</span>
        <h2>Contact the operator</h2>
        <p>
          Email <a href="mailto:support@auditova.cloud">support@auditova.cloud</a>{" "}
          for beta access questions, product feedback, account support, privacy
          requests, or legal notices.
        </p>
        <a className="legal-contact-button" href="mailto:support@auditova.cloud">
          EMAIL SUPPORT@AUDITOVA.CLOUD
        </a>
      </section>
      <section>
        <span>02 / CONTEXT</span>
        <h2>What to include</h2>
        <p>
          Include the email associated with your request and a concise
          description of what happened. Do not email passwords, authentication
          tokens, payment details, or other sensitive credentials.
        </p>
      </section>
      <section>
        <span>03 / OPERATOR</span>
        <h2>Independent beta status</h2>
        <p>
          Auditova is currently run by an individual operator rather than a
          dedicated support organization. Messages are reviewed directly, but no
          specific response time is promised during the beta.
        </p>
      </section>
    </LegalPageShell>
  );
}
