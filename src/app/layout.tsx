import type { Metadata, Viewport } from 'next';
import './globals.css';
import './reference.css';

const siteUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'Auditova | The Evidence Courtroom',
    template: '%s | Auditova',
  },
  description:
    'Auditova examines public evidence for and against product ideas and makes the unknowns explicit.',
  applicationName: 'Auditova',
  alternates: { canonical: '/' },
  openGraph: {
    type: 'website',
    url: siteUrl,
    siteName: 'Auditova',
    title: 'Auditova | The Evidence Courtroom',
    description: 'Examine public evidence for and against a product idea before investing in it.',
  },
  twitter: {
    card: 'summary',
    title: 'Auditova | The Evidence Courtroom',
    description: 'Examine public evidence for and against a product idea before investing in it.',
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: '#faf7ef',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-scroll-behavior="smooth">
      <body>
        <div className="auditova-root">{children}</div>
      </body>
    </html>
  );
}
