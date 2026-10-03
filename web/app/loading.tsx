import styles from "./error-page.module.css";

export default function Loading() {
  return (
    <main className={styles.page} role="status" aria-live="polite">
      <section className={styles.panel}>
        <span className={styles.loadingMark} aria-hidden="true" />
        <span className={styles.label}>PREPARING COURT RECORD</span>
        <h1 className={styles.title}>Gathering the available evidence.</h1>
        <p className={styles.message}>The docket will appear shortly.</p>
      </section>
    </main>
  );
}
