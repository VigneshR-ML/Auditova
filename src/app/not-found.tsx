import Link from 'next/link';
import { ArrowLeft, Scale } from 'lucide-react';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';

export const metadata = { title: 'Page not found' };

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="container-page flex min-h-[60vh] flex-col items-center justify-center py-20 text-center">
        <span className="flex h-14 w-14 items-center justify-center rounded-full bg-ink/[0.05] text-ink-muted">
          <Scale className="h-6 w-6" aria-hidden />
        </span>
        <p className="docket mt-6 text-brass-dark">404 · Not on the docket</p>
        <h1 className="mt-2 max-w-xl text-[2rem] leading-[1.08] sm:text-[2.6rem]">
          This page isn’t part of any case on record.
        </h1>
        <p className="mt-3 max-w-md text-[15px] leading-relaxed text-ink-muted">
          The link may be broken, expired, or the page may have been moved. If you followed a share link, the owner may
          have turned it off.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <Link href="/" className="btn btn-primary">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Back to home
          </Link>
          <Link href="/app" className="btn btn-outline">
            Go to your docket
          </Link>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
