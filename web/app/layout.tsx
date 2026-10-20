import type { Metadata } from "next";
import "./globals.css";
import { AnalyticsProvider } from "./_components/analytics-provider";
import { SITE_URL } from "@/lib/site-url";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Auditova | The Evidence Courtroom",
    template: "%s | Auditova",
  },
  description:
    "Auditova examines public evidence for and against product ideas and makes the unknowns explicit.",
  applicationName: "Auditova",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: "Auditova",
    title: "Auditova | The Evidence Courtroom",
    description:
      "Examine public evidence for and against a product idea before investing in it.",
  },
  twitter: {
    card: "summary",
    title: "Auditova | The Evidence Courtroom",
    description:
      "Examine public evidence for and against a product idea before investing in it.",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>
        <AnalyticsProvider>{children}</AnalyticsProvider>
      </body>
    </html>
  );
}
