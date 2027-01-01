import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/fraunces/full.css';
import '@fontsource-variable/instrument-sans';
import '@fontsource/ibm-plex-mono/400.css';
import '@fontsource/ibm-plex-mono/500.css';
import '@fontsource/ibm-plex-mono/600.css';
import './globals.css';

const siteUrl = (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: {
    default: 'Auditova — The evidence courtroom for startup ideas',
    template: '%s · Auditova',
  },
  description:
    'Put your startup idea on the stand. Auditova gathers live public evidence, scores 14 weighted dimensions, runs an adversarial hearing and returns a cited BUILD, PIVOT or KILL verdict — with every citation verified against its source.',
  applicationName: 'Auditova',
  keywords: ['startup idea validation', 'evidence', 'AI audit', 'citations', 'startup courtroom', 'build pivot kill'],
  openGraph: {
    type: 'website',
    siteName: 'Auditova',
    title: 'Auditova — Every verdict cited. Every citation verified.',
    description:
      'An evidence courtroom for startup ideas: live public evidence, a 14-dimension scorecard, adversarial debate, a citation-faithfulness guard and a cited verdict.',
    url: '/',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Auditova — Every verdict cited. Every citation verified.',
    description:
      'Put a startup idea on the stand: live evidence, adversarial debate, a citation-faithfulness guard and a BUILD / PIVOT / KILL verdict.',
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: '#f3eee4',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-parchment font-sans text-ink antialiased">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-ink focus:px-4 focus:py-2 focus:text-parchment"
        >
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
