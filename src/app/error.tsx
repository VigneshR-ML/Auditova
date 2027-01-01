'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { RotateCcw, TriangleAlert } from 'lucide-react';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error('[ui] page error:', error.message);
  }, [error]);

  return (
    <div className="public-page error-page">
      <div className="error-panel">
        <span className="error-icon" aria-hidden>
          <TriangleAlert size={22} />
        </span>
        <span className="figure-label">THE COURT WAS INTERRUPTED</span>
        <h1>Something went wrong while loading this page.</h1>
        <p>
          It isn&rsquo;t your fault, and nothing has been charged. Try again — if a hearing was running, it keeps
          going on the server and will be waiting for you on your docket.
        </p>
        {error.digest ? (
          <small className="error-digest">Reference: {error.digest}</small>
        ) : null}
        <div className="error-actions">
          <button type="button" onClick={reset} className="button">
            <RotateCcw size={15} aria-hidden /> Try again
          </button>
          <Link href="/app" className="button button-secondary">
            Back to docket
          </Link>
        </div>
      </div>
    </div>
  );
}
