import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://auditova.app"),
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
    url: "https://auditova.app",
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
      <body>{children}</body>
    </html>
  );
}
