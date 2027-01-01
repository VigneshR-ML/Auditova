import Link from 'next/link';
import { ArrowLeft, Scale } from 'lucide-react';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="public-page not-found-page">
        <div className="error-panel">
          <span className="error-icon" aria-hidden>
            <Scale size={24} />
          </span>
          <span className="figure-label">404 / NOT ON THE DOCKET</span>
          <h1>This page isn&rsquo;t part of any case on record.</h1>
          <p>
            The link may be broken, expired, or the page may have been moved. If you followed a share link, the owner
            may have turned it off.
          </p>
          <div className="error-actions">
            <Link href="/" className="button">
              <ArrowLeft size={15} aria-hidden /> Back to home
            </Link>
            <Link href="/app" className="button button-secondary">
              Go to your docket
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
