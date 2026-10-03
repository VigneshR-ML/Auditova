import Link from "next/link";
import styles from "./error-page.module.css";

export default function NotFound() {
  return (
    <main className={styles.page}>
      <section className={styles.panel}>
        <span className={styles.label}>CASE STATUS / 404</span>
        <h1 className={styles.title}>This record is not on the docket.</h1>
        <p className={styles.message}>
          It may have moved, been removed, or never been published for public review.
        </p>
        <div className={styles.actions}>
          <Link className={styles.action} href="/">
            Return home
          </Link>
        </div>
      </section>
    </main>
  );
}
