"use client";

import { useEffect } from "react";
import Link from "next/link";
import * as Sentry from "@sentry/nextjs";
import styles from "./error-page.module.css";

export default function Error({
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
    <main className={styles.page} role="alert">
      <section className={styles.panel}>
        <span className={styles.label}>CASE STATUS / 500</span>
        <h1 className={styles.title}>The record could not be opened.</h1>
        <p className={styles.message}>
          The court encountered an unexpected error while preparing this page.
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
  );
}
