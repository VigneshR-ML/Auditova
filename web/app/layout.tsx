import type { Metadata } from "next";
import "./globals.css";
import { AnalyticsProvider } from "./_components/analytics-provider";
import { SITE_URL } from "@/lib/site-url";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: "Auditova — Stress-test your startup idea against real public market evidence",
    template: "%s | Auditova",
  },
  description:
    "For solo founders, product managers, and researchers. Enter a one-line pitch or niche to get a cited For/Against market-validation report, competitor teardown, and explicit unknowns before you build.",
  applicationName: "Auditova",
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: "Auditova",
    title: "Auditova — Stress-test your startup idea against real public market evidence",
    description:
      "Enter a one-line pitch or market niche. Get a cited For/Against market-validation dossier, competitor teardown, and explicit unknowns before you build.",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "Auditova — Evidence-backed startup idea validation",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "Auditova — Stress-test your startup idea against real public market evidence",
    description:
      "Enter a one-line pitch or niche. Get a cited For/Against market-validation report and explicit unknowns before you build.",
    images: ["/og-image.png"],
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
