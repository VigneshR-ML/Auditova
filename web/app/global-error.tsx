"use client";

import { useEffect } from "react";
import Link from "next/link";
import * as Sentry from "@sentry/nextjs";
import styles from "./error-page.module.css";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
    if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
      Sentry.captureException(error);
    }
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0 }}>
        <main className={styles.page} role="alert">
          <section className={styles.panel}>
            <span className={styles.label}>SYSTEM STATUS / 500</span>
            <h1 className={styles.title}>The courtroom is temporarily unavailable.</h1>
            <p className={styles.message}>
              Please try the request again. No case data has been changed.
            </p>
            <div className={styles.actions}>
              <button type="button" className={styles.action} onClick={reset}>
                Try again
              </button>
              <Link className={`${styles.action} ${styles.actionSecondary}`} href="/">
                Return home
              </Link>
            </div>
          </section>
        </main>
      </body>
    </html>
  );
}
