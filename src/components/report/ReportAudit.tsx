import {
  Check,
  CircleAlert,
  CircleCheck,
  CircleX,
  Clock,
  Database,
  Info,
  ShieldAlert,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import type { ReportPayload, RunRecord, SourceStatus } from '@/lib/types';
import { SectionHeading, fmtDateTime } from './Section';

export function ReportCitationAudit({ report }: { report: ReportPayload }) {
  const audit = report.citation_audit;
  const unverified = audit.unverified_claims ?? [];
  const flagged = audit.unverified + audit.missing_source;
  const stats = [
    {
      label: 'Grounding rate',
      value: `${Math.round(audit.grounding_rate * 100)}%`,
      hint: `${audit.grounded_claims} of ${audit.total_claims} claims carry a verified citation`,
    },
    {
      label: 'Citation accuracy',
      value: `${(audit.citation_accuracy * 100).toFixed(1)}%`,
      hint: `${audit.verified + audit.fuzzy} of ${audit.total_citations} quotes found in their source`,
    },
    {
      label: 'Verified quotes',
      value: String(audit.verified),
      hint: `${audit.fuzzy} fuzzy match${audit.fuzzy === 1 ? '' : 'es'} accepted`,
    },
    {
      label: 'Failed citations',
      value: String(flagged),
      hint: `${audit.unverified} unverified · ${audit.missing_source} missing source`,
    },
  ];

  return (
    <section id="citation-audit" className="scroll-mt-24">
      <SectionHeading
        eyebrow="Citation-faithfulness guard"
        title="Every citation, checked against its source"
        intro="Before the verdict was sealed, the guard re-opened every retrieved document and searched for the exact text each claim cited. Claims whose quotes could not be found lost their grounding; evidence-dependent dimensions without a verified citation were capped at 30/100."
      />

      <div className="card overflow-hidden">
        <div
          className={`flex flex-col gap-3 border-b p-5 sm:flex-row sm:items-center sm:justify-between ${
            audit.passed ? 'border-forest/20 bg-forest/[0.05]' : 'border-oxblood/20 bg-oxblood/[0.05]'
          }`}
        >
          <div className="flex items-start gap-3">
            {audit.passed ? (
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-forest" aria-hidden />
            ) : (
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-oxblood" aria-hidden />
            )}
            <div>
              <p className={`font-display text-lg font-semibold ${audit.passed ? 'text-forest' : 'text-oxblood'}`}>
                {audit.passed ? 'Citation guard passed' : 'Citation guard flagged gaps'}
              </p>
              <p className="mt-0.5 text-sm leading-relaxed text-ink-soft">
                {audit.passed
                  ? 'At least 80% of claims are grounded in verified quotes. Unverified details are listed below.'
                  : 'Fewer than 80% of claims are grounded in verified quotes. Confidence was downgraded and unverified claims are listed below.'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-[3px] border px-2.5 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.12em] ${
                audit.passed ? 'border-forest/25 bg-forest/[0.07] text-forest' : 'border-oxblood/25 bg-oxblood/[0.07] text-oxblood'
              }`}
            >
              {audit.passed ? <Check className="h-3.5 w-3.5" aria-hidden /> : <CircleAlert className="h-3.5 w-3.5" aria-hidden />}
              {audit.passed ? 'grounded' : 'gaps found'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-px bg-rule lg:grid-cols-4">
          {stats.map((s) => (
            <div key={s.label} className="bg-parchment-light p-5">
              <p className="docket-sm text-ink-muted">{s.label}</p>
              <p className="mt-2 font-display text-3xl font-semibold leading-none text-ink">{s.value}</p>
              <p className="mt-2 text-xs leading-relaxed text-ink-muted">{s.hint}</p>
            </div>
          ))}
        </div>

        <div className="border-t border-rule p-5 sm:p-6">
          <p className="docket text-brass-dark">How to read this</p>
          <ul className="mt-3 grid gap-2 text-sm leading-relaxed text-ink-soft sm:grid-cols-2">
            <li className="flex items-start gap-2">
              <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-forest" aria-hidden />
              <span>
                <strong className="text-ink">Verified</strong> — the quoted text appears in the retrieved source
                (after whitespace and punctuation normalisation).
              </span>
            </li>
            <li className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-brass-dark" aria-hidden />
              <span>
                <strong className="text-ink">Fuzzy</strong> — the quote closely matches a passage in the source but
                not verbatim; treated as grounded, still readable.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-oxblood" aria-hidden />
              <span>
                <strong className="text-ink">Unverified</strong> — the quote could not be located; the claim is
                <span className="mono"> grounded:false</span> and never counted as evidence.
              </span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-oxblood" aria-hidden />
              <span>
                <strong className="text-ink">The 30-point cap</strong> — dimensions that need external evidence with
                zero verified citations cannot score above 30/100, however confident the analysis was.
              </span>
            </li>
          </ul>
        </div>
      </div>

      {unverified.length > 0 && (
        <div className="card-flat mt-4 overflow-hidden">
          <div className="border-b border-rule bg-oxblood/[0.04] px-5 py-3">
            <p className="docket text-oxblood">Unverified claims ({unverified.length})</p>
          </div>
          <ul className="divide-y divide-rule">
            {unverified.map((u, i) => (
              <li key={i} className="px-5 py-4">
                <p className="docket-sm text-ink-muted">{u.where}</p>
                <p className="mt-1 text-sm leading-relaxed text-ink-soft">{u.claim}</p>
                {u.issues.length > 0 && (
                  <ul className="mt-2 list-disc space-y-0.5 pl-4 text-xs text-oxblood">
                    {u.issues.map((issue, j) => (
                      <li key={j}>{issue}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const SOURCE_STATUS_UI: Record<SourceStatus['status'], { label: string; cls: string; icon: React.ReactNode }> = {
  ok: { label: 'Collected', cls: 'border-forest/25 bg-forest/[0.07] text-forest', icon: <Check className="h-3 w-3" aria-hidden /> },
  empty: { label: 'No hits', cls: 'border-ink/15 bg-ink/[0.04] text-ink-muted', icon: <Clock className="h-3 w-3" aria-hidden /> },
  skipped: { label: 'Skipped', cls: 'border-ink/15 bg-transparent text-ink-muted', icon: <Info className="h-3 w-3" aria-hidden /> },
  error: { label: 'Error', cls: 'border-oxblood/25 bg-oxblood/[0.06] text-oxblood', icon: <CircleAlert className="h-3 w-3" aria-hidden /> },
};

export function ReportSources({ report }: { report: ReportPayload }) {
  const sources = report.sources_queried ?? [];
  return (
    <section id="sources" className="scroll-mt-24">
      <SectionHeading
        eyebrow="Where the evidence came from"
        title="Sources queried"
        intro="Every retrieval stage reports what it did. Keyless public sources always run; premium search providers, Reddit and LLM deliberation only run when the deployment has their keys. Skipped or errored sources are shown, never hidden."
      />
      {sources.length === 0 ? (
        <p className="text-sm text-ink-muted">No source status was recorded for this hearing.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {sources.map((s) => {
            const ui = SOURCE_STATUS_UI[s.status] ?? SOURCE_STATUS_UI.empty;
            return (
              <div key={s.id} className="card-flat flex flex-col p-4">
                <div className="flex items-center gap-2">
                  <Database className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden />
                  <p className="font-semibold leading-snug text-ink">{s.label}</p>
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${ui.cls}`}>
                    {ui.icon}
                    {ui.label}
                  </span>
                  <span className="pill">kept {s.count}</span>
                </div>
                {s.note && <p className="mt-2 break-words text-xs leading-relaxed text-ink-muted">{s.note}</p>}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function ReportMethod({
  report,
  run,
  mode,
}: {
  report: ReportPayload;
  run: RunRecord;
  mode: 'owner' | 'public';
}) {
  const limitations = report.limitations ?? [];
  return (
    <section id="method" className="scroll-mt-24">
      <SectionHeading
        eyebrow="Record & limitations"
        title="Method, provenance & what this report does not know"
        intro="A verdict is only as honest as its caveats. This is how the hearing was run and where its evidence stops."
      />
      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="card p-5 sm:p-6">
          <p className="docket text-brass-dark">Limitations on record</p>
          <ul className="mt-3 space-y-2.5">
            {limitations.map((l, i) => (
              <li key={i} className="flex items-start gap-2.5 text-sm leading-relaxed text-ink-soft">
                <span className="mono mt-0.5 shrink-0 text-[11px] text-ink-muted">{String(i + 1).padStart(2, '0')}</span>
                <span>{l}</span>
              </li>
            ))}
          </ul>
        </div>
        <aside className="card p-5 sm:p-6">
          <p className="docket text-brass-dark">Provenance</p>
          <dl className="mt-4 space-y-3 text-sm">
            <div>
              <dt className="docket-sm text-ink-muted">Engine</dt>
              <dd className="mt-0.5 text-ink-soft">{report.engine.label}</dd>
            </div>
            <div>
              <dt className="docket-sm text-ink-muted">Rubric</dt>
              <dd className="mt-0.5 text-ink-soft">
                {report.scoring.rubric} <span className="mono text-xs text-ink-muted">({report.scoring.weights_version})</span>
              </dd>
            </div>
            <div>
              <dt className="docket-sm text-ink-muted">Hearing</dt>
              <dd className="mt-0.5 text-ink-soft">
                v{run.version} · plan {run.plan} · run {run.id.slice(0, 8)}
              </dd>
            </div>
            <div>
              <dt className="docket-sm text-ink-muted">Sealed</dt>
              <dd className="mt-0.5 text-ink-soft">{fmtDateTime(report.generated_at)}</dd>
            </div>
            <div>
              <dt className="docket-sm text-ink-muted">Documents retained</dt>
              <dd className="mt-0.5 text-ink-soft">{report.citation_audit.total_citations} citations checked</dd>
            </div>
          </dl>
          <div className="mt-5 rounded-[3px] border border-rule bg-parchment/60 p-3.5">
            <p className="docket-sm flex items-center gap-1.5 text-ink-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-forest" aria-hidden /> Verifiable evidence envelope
            </p>
            <p className="mt-1.5 text-xs leading-relaxed text-ink-soft">
              {mode === 'owner'
                ? 'Download the Evidence Envelope from the toolbar to get every claim, the exact matched quote, the source URL and a SHA-256 hash of each retrieved document, sealed by an integrity hash over the whole record.'
                : 'The report owner can export the verifiable Evidence Envelope: every claim, matched quote, source URL and a SHA-256 hash of each retrieved document, sealed by one integrity hash.'}{' '}
              <span className="mono">auditova.evidence-envelope/v1</span>
            </p>
          </div>
          {report.judge_verdict_overridden && (
            <p className="mt-4 flex items-start gap-2 rounded-[3px] border border-brass/35 bg-brass/[0.08] p-3 text-xs leading-relaxed text-ink-soft">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brass-dark" aria-hidden />
              The deliberation engine proposed a verdict outside the evidence-capped score band. The deterministic
              ruling was restored so the arithmetic and the verdict cannot disagree.
            </p>
          )}
        </aside>
      </div>
    </section>
  );
}
