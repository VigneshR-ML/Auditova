'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { RotateCcw, TriangleAlert } from 'lucide-react';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[ui] page error:', error.message);
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center px-5 py-16">
      <div className="card w-full max-w-lg p-7 text-center sm:p-10">
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-oxblood/[0.08] text-oxblood">
          <TriangleAlert className="h-5 w-5" aria-hidden />
        </span>
        <p className="docket mt-5 text-oxblood">The court was interrupted</p>
        <h1 className="mt-2 text-[1.8rem] leading-tight">Something went wrong while loading this page.</h1>
        <p className="mt-3 text-sm leading-relaxed text-ink-muted">
          It isn’t your fault, and nothing has been charged. Try again — if a hearing was running, it keeps going on the
          server and will be waiting for you on your docket.
        </p>
        {error.digest && <p className="mono mt-3 text-[11px] text-ink-muted">Reference: {error.digest}</p>}
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={reset} className="btn btn-primary">
            <RotateCcw className="h-4 w-4" aria-hidden /> Try again
          </button>
          <Link href="/app" className="btn btn-outline">
            Back to docket
          </Link>
        </div>
      </div>
    </div>
  );
}
