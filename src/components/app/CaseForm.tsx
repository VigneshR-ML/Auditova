'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, CircleAlert, Gavel, Info, Link2, LoaderCircle, Plus, X } from 'lucide-react';
import { ApiClientError, apiFetch, errorMessage, fieldErrorsFrom } from '@/lib/client';
import { caseFieldsSchema } from '@/lib/schemas';
import type { CaseInput, CaseRecord, RunRecord } from '@/lib/types';

type FieldKey =
  | 'title'
  | 'one_liner'
  | 'description'
  | 'customer'
  | 'business_model'
  | 'price_point'
  | 'stage'
  | 'geography'
  | 'founder_advantage'
  | 'links'
  | 'notes';

type Errors = Partial<Record<FieldKey | 'form', string>>;

const STAGES = ['Idea', 'Researching', 'Prototype / MVP', 'Early revenue', 'Growing'];

function Spinner() {
  return <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />;
}

function FieldError({ message, id }: { message?: string; id: string }) {
  if (!message) return null;
  return (
    <p id={id} className="field-error" role="alert">
      {message}
    </p>
  );
}

export function CaseForm({
  mode,
  initial,
  maxLinks,
  notesLimit = 3000,
  canRunAudit = false,
  auditsRemaining = 0,
  className = '',
}: {
  mode: 'create' | 'edit';
  initial?: Partial<CaseInput> & { id?: string };
  maxLinks: number;
  notesLimit?: number;
  canRunAudit?: boolean;
  auditsRemaining?: number;
  className?: string;
}) {
  const router = useRouter();
  const linkCap = Math.max(1, maxLinks);

  const [title, setTitle] = useState(initial?.title ?? '');
  const [oneLiner, setOneLiner] = useState(initial?.one_liner ?? '');
  const [description, setDescription] = useState(initial?.description ?? '');
  const [customer, setCustomer] = useState(initial?.customer ?? '');
  const [businessModel, setBusinessModel] = useState(initial?.business_model ?? '');
  const [pricePoint, setPricePoint] = useState(initial?.price_point ?? '');
  const [stage, setStage] = useState(initial?.stage ?? '');
  const [geography, setGeography] = useState(initial?.geography ?? '');
  const [founderAdvantage, setFounderAdvantage] = useState(initial?.founder_advantage ?? '');
  const [links, setLinks] = useState<string[]>(initial?.links && initial.links.length > 0 ? initial.links : []);
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [openHearing, setOpenHearing] = useState(canRunAudit);
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);

  const errorList = useMemo(() => Object.entries(errors).filter(([, v]) => Boolean(v)) as [string, string][], [errors]);

  function clearError(key: FieldKey) {
    setErrors((prev) => (prev[key] || prev.form ? { ...prev, [key]: undefined, form: undefined } : prev));
  }

  function updateLink(index: number, value: string) {
    clearError('links');
    setLinks((prev) => prev.map((l, i) => (i === index ? value : l)));
  }

  function addLink() {
    setLinks((prev) => (prev.length >= linkCap ? prev : [...prev, '']));
  }

  function removeLink(index: number) {
    clearError('links');
    setLinks((prev) => prev.filter((_, i) => i !== index));
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setErrors({});

    const cleanedLinks = links.map((l) => l.trim()).filter((l) => l.length > 0);
    const payload = {
      title: title.trim(),
      one_liner: oneLiner.trim(),
      description: description.trim(),
      customer: customer.trim(),
      business_model: businessModel.trim(),
      price_point: pricePoint.trim(),
      stage: stage.trim(),
      geography: geography.trim(),
      founder_advantage: founderAdvantage.trim(),
      links: cleanedLinks,
      notes: notes.trim(),
    };

    const parsed = caseFieldsSchema.safeParse(payload);
    if (!parsed.success) {
      const next: Errors = {};
      for (const issue of parsed.error.issues) {
        const raw = issue.path.map(String).join('.') || 'form';
        const key = (raw.startsWith('links') ? 'links' : raw) as FieldKey;
        if (!next[key]) next[key] = issue.message;
      }
      setErrors(next);
      // Bring the first problem into view.
      requestAnimationFrame(() => {
        document.querySelector('[aria-invalid="true"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
      return;
    }

    setBusy(true);
    try {
      if (mode === 'create') {
        const created = await apiFetch<{ case: CaseRecord }>('/api/cases', { method: 'POST', body: payload });
        if (openHearing && canRunAudit) {
          try {
            const { run } = await apiFetch<{ run: RunRecord }>(`/api/cases/${created.case.id}/audits`, {
              method: 'POST',
            });
            router.push(`/app/runs/${run.id}`);
            return;
          } catch (auditErr) {
            // The case exists; send the user to its file so they can start the hearing there.
            if (auditErr instanceof ApiClientError) {
              router.push(`/app/cases/${created.case.id}?audit_error=${encodeURIComponent(auditErr.message)}`);
              return;
            }
            throw auditErr;
          }
        }
        router.push(`/app/cases/${created.case.id}`);
        router.refresh();
        return;
      }

      const updated = await apiFetch<{ case: CaseRecord }>(`/api/cases/${initial?.id}`, { method: 'PATCH', body: payload });
      router.push(`/app/cases/${updated.case.id}`);
      router.refresh();
    } catch (err) {
      const fieldErrs = fieldErrorsFrom(err);
      let mapped: Errors = {};
      for (const [key, message] of Object.entries(fieldErrs)) {
        const k = (key.startsWith('links') ? 'links' : key) as FieldKey;
        if (!mapped[k]) mapped[k] = message;
      }
      if (Object.keys(mapped).length > 0) {
        setErrors(mapped);
      } else {
        mapped = { form: errorMessage(err) };
        setErrors(mapped);
      }
      setBusy(false);
      requestAnimationFrame(() => {
        document.getElementById('case-form-error')?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    }
  }

  const titleError = errors.title;
  const submitLabel =
    mode === 'create'
      ? openHearing && canRunAudit
        ? 'File case & open hearing'
        : 'File case'
      : 'Save changes';

  return (
    <form onSubmit={onSubmit} noValidate className={`space-y-6 ${className}`}>
      {errorList.length > 0 && (
        <div
          id="case-form-error"
          role="alert"
          className="rounded-[3px] border border-oxblood/30 bg-oxblood/[0.06] px-4 py-3 text-sm text-oxblood"
        >
          {errors.form ? (
            errorMessage(errors.form)
          ) : (
            <>
              <p className="font-semibold">A few answers need attention before this can be filed:</p>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                {errorList.map(([key, message]) => (
                  <li key={key}>{message}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {/* ── The filing ─────────────────────────────────────────────────────── */}
      <section className="card p-5 sm:p-7">
        <div className="flex items-baseline gap-2.5">
          <span className="mono text-[11px] font-semibold text-brass-dark">01</span>
          <div>
            <h2 className="font-display text-xl leading-tight">The filing</h2>
            <p className="mt-1 text-sm text-ink-muted">What is the idea, in plain language?</p>
          </div>
        </div>

        <div className="mt-6 space-y-5">
          <div>
            <label htmlFor="case-title" className="label">
              Case title <span className="text-oxblood">*</span>
            </label>
            <input
              id="case-title"
              className="input"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                clearError('title');
              }}
              maxLength={120}
              placeholder="e.g. Bookkeeping co-pilot for independent physio clinics"
              aria-invalid={titleError ? 'true' : undefined}
              aria-describedby={titleError ? 'case-title-error' : undefined}
              required
            />
            <FieldError id="case-title-error" message={titleError} />
            <p className="hint mt-1">A short docket name — 3 to 120 characters.</p>
          </div>

          <div>
            <label htmlFor="case-one-liner" className="label">
              One-liner <span className="text-oxblood">*</span>
            </label>
            <input
              id="case-one-liner"
              className="input"
              value={oneLiner}
              onChange={(e) => {
                setOneLiner(e.target.value);
                clearError('one_liner');
              }}
              maxLength={280}
              placeholder="One sentence: who it is for and what it does."
              aria-invalid={errors.one_liner ? 'true' : undefined}
              aria-describedby={errors.one_liner ? 'case-one-liner-error' : 'case-one-liner-hint'}
              required
            />
            <FieldError id="case-one-liner-error" message={errors.one_liner} />
            <div className="mt-1 flex items-center justify-between gap-3">
              <p id="case-one-liner-hint" className="hint">
                This appears at the top of the sealed report.
              </p>
              <span className="mono shrink-0 text-[11px] text-ink-muted">{oneLiner.length}/280</span>
            </div>
          </div>

          <div>
            <label htmlFor="case-description" className="label">
              Description <span className="text-oxblood">*</span>
            </label>
            <textarea
              id="case-description"
              className="input min-h-[8.5rem]"
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                clearError('description');
              }}
              maxLength={5000}
              rows={6}
              placeholder="How it works, what problem it solves, what you would build first, and anything you already know about the market."
              aria-invalid={errors.description ? 'true' : undefined}
              aria-describedby={errors.description ? 'case-description-error' : 'case-description-hint'}
              required
            />
            <FieldError id="case-description-error" message={errors.description} />
            <div className="mt-1 flex items-center justify-between gap-3">
              <p id="case-description-hint" className="hint">
                The hearing reads this to form its hypotheses and riskiest assumption.
              </p>
              <span className="mono shrink-0 text-[11px] text-ink-muted">{description.length}/5000</span>
            </div>
          </div>
        </div>
      </section>

      {/* ── Customer & money ───────────────────────────────────────────────── */}
      <section className="card p-5 sm:p-7">
        <div className="flex items-baseline gap-2.5">
          <span className="mono text-[11px] font-semibold text-brass-dark">02</span>
          <div>
            <h2 className="font-display text-xl leading-tight">Customer &amp; money</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Who pays, how much, and how you reach them. Clear buyer language makes the evidence searches sharper.
            </p>
          </div>
        </div>

        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label htmlFor="case-customer" className="label">
              Who is the paying customer? <span className="text-oxblood">*</span>
            </label>
            <input
              id="case-customer"
              className="input"
              value={customer}
              onChange={(e) => {
                setCustomer(e.target.value);
                clearError('customer');
              }}
              maxLength={300}
              placeholder="Be specific: independent physiotherapy clinics with 1–5 practitioners in the UK"
              aria-invalid={errors.customer ? 'true' : undefined}
              aria-describedby={errors.customer ? 'case-customer-error' : undefined}
              required
            />
            <FieldError id="case-customer-error" message={errors.customer} />
          </div>

          <div>
            <label htmlFor="case-business-model" className="label">
              How does it make money? <span className="text-oxblood">*</span>
            </label>
            <input
              id="case-business-model"
              className="input"
              value={businessModel}
              onChange={(e) => {
                setBusinessModel(e.target.value);
                clearError('business_model');
              }}
              maxLength={300}
              placeholder="e.g. Monthly SaaS subscription per clinic"
              aria-invalid={errors.business_model ? 'true' : undefined}
              aria-describedby={errors.business_model ? 'case-business-model-error' : undefined}
              required
            />
            <FieldError id="case-business-model-error" message={errors.business_model} />
          </div>

          <div>
            <label htmlFor="case-price" className="label">
              Price point
            </label>
            <input
              id="case-price"
              className="input"
              value={pricePoint}
              onChange={(e) => {
                setPricePoint(e.target.value);
                clearError('price_point');
              }}
              maxLength={120}
              placeholder="e.g. £79 per month, or $0.02 per claim"
              aria-invalid={errors.price_point ? 'true' : undefined}
            />
            <FieldError id="case-price-point-error" message={errors.price_point} />
          </div>

          <div>
            <label htmlFor="case-stage" className="label">
              Stage
            </label>
            <input
              id="case-stage"
              className="input"
              list="case-stage-options"
              value={stage}
              onChange={(e) => {
                setStage(e.target.value);
                clearError('stage');
              }}
              maxLength={80}
              placeholder="e.g. Idea, or Prototype / MVP"
              aria-invalid={errors.stage ? 'true' : undefined}
            />
            <datalist id="case-stage-options">
              {STAGES.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
            <FieldError id="case-stage-error" message={errors.stage} />
          </div>

          <div>
            <label htmlFor="case-geography" className="label">
              Where will you sell first?
            </label>
            <input
              id="case-geography"
              className="input"
              value={geography}
              onChange={(e) => {
                setGeography(e.target.value);
                clearError('geography');
              }}
              maxLength={120}
              placeholder="e.g. United Kingdom, or English-speaking SMBs"
              aria-invalid={errors.geography ? 'true' : undefined}
            />
            <FieldError id="case-geography-error" message={errors.geography} />
          </div>
        </div>
      </section>

      {/* ── Advantage, links & notes ───────────────────────────────────────── */}
      <section className="card p-5 sm:p-7">
        <div className="flex items-baseline gap-2.5">
          <span className="mono text-[11px] font-semibold text-brass-dark">03</span>
          <div>
            <h2 className="font-display text-xl leading-tight">Advantage, links &amp; notes</h2>
            <p className="mt-1 text-sm text-ink-muted">
              Optional, but a founder advantage and your own public links give the hearing more to test.
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-5">
          <div>
            <label htmlFor="case-advantage" className="label">
              Founder advantage
            </label>
            <textarea
              id="case-advantage"
              className="input"
              value={founderAdvantage}
              onChange={(e) => {
                setFounderAdvantage(e.target.value);
                clearError('founder_advantage');
              }}
              maxLength={1000}
              rows={3}
              placeholder="Why you? Domain expertise, distribution, proprietary data, unfair access…"
              aria-invalid={errors.founder_advantage ? 'true' : undefined}
            />
            <FieldError id="case-founder_advantage-error" message={errors.founder_advantage} />
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor={links.length === 0 ? 'case-link-add' : undefined} className="label">
                Your links <span className="font-normal text-ink-muted">(optional)</span>
              </label>
              <span className="hint">
                {links.filter((l) => l.trim()).length}/{linkCap} links
              </span>
            </div>
            {links.length === 0 ? (
              <button type="button" id="case-link-add" className="btn btn-outline btn-sm" onClick={addLink}>
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add a link
              </button>
            ) : (
              <ul className="space-y-2.5">
                {links.map((link, i) => (
                  <li key={i} className="flex items-start gap-2">
                    <div className="relative flex-1">
                      <Link2
                        className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                        aria-hidden
                      />
                      <input
                        className="input pl-9"
                        type="url"
                        inputMode="url"
                        value={link}
                        onChange={(e) => updateLink(i, e.target.value)}
                        maxLength={600}
                        placeholder="https://your landing page, demo, deck or repo"
                        aria-label={`Link ${i + 1}`}
                        aria-invalid={errors.links ? 'true' : undefined}
                      />
                    </div>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm mt-0.5 text-ink-muted hover:text-oxblood"
                      onClick={() => removeLink(i)}
                      aria-label={`Remove link ${i + 1}`}
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {links.length > 0 && links.length < linkCap && (
              <button type="button" className="btn btn-outline btn-sm mt-3" onClick={addLink}>
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add another link
              </button>
            )}
            <FieldError id="case-links-error" message={errors.links} />
            <p className="hint mt-2 flex items-start gap-1.5">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              <span>
                Auditova fetches each link securely and adds it to the evidence docket as your own submission. Up to{' '}
                {linkCap} link{linkCap === 1 ? '' : 's'} on your plan. Public http(s) URLs only.
              </span>
            </p>
          </div>

          <div>
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor="case-notes" className="label">
                Private notes <span className="font-normal text-ink-muted">(optional)</span>
              </label>
              <span className="mono text-[11px] text-ink-muted">
                {notes.length}/{notesLimit}
              </span>
            </div>
            <textarea
              id="case-notes"
              className="input"
              value={notes}
              onChange={(e) => {
                setNotes(e.target.value);
                clearError('notes');
              }}
              maxLength={notesLimit}
              rows={3}
              placeholder="Anything else the court should know — previous tests, conversations, constraints. Not required."
              aria-invalid={errors.notes ? 'true' : undefined}
            />
            <FieldError id="case-notes-error" message={errors.notes} />
          </div>
        </div>
      </section>

      {/* ── Submit bar ─────────────────────────────────────────────────────── */}
      <div className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        {mode === 'create' ? (
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[#8a1c1c]"
              checked={openHearing && canRunAudit}
              disabled={!canRunAudit}
              onChange={(e) => setOpenHearing(e.target.checked)}
            />
            <span className="text-sm leading-snug">
              <span className="flex items-center gap-1.5 font-semibold text-ink">
                <Gavel className="h-3.5 w-3.5 text-brass-dark" aria-hidden />
                Open a hearing as soon as this is filed
              </span>
              <span className="mt-0.5 block text-xs text-ink-muted">
                {canRunAudit ? (
                  <>
                    Uses 1 of your {auditsRemaining} remaining audit{auditsRemaining === 1 ? '' : 's'} this period. A
                    failed or cancelled hearing is refunded automatically.
                  </>
                ) : (
                  <>
                    You have no audits left this period. You can still file the case and open a hearing after the
                    period resets or after upgrading.
                  </>
                )}
              </span>
            </span>
          </label>
        ) : (
          <p className="flex items-start gap-2 text-xs leading-relaxed text-ink-muted sm:max-w-md">
            <CircleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brass-dark" aria-hidden />
            Saving changes does not alter hearings that have already been sealed — each hearing keeps the filing it
            was given.
          </p>
        )}

        <div className="flex shrink-0 items-center gap-2">
          <Link
            href={mode === 'edit' && initial?.id ? `/app/cases/${initial.id}` : '/app'}
            className="btn btn-outline"
            aria-disabled={busy}
          >
            Cancel
          </Link>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? <Spinner /> : null}
            {busy ? 'Filing…' : submitLabel}
            {!busy && <ArrowRight className="h-4 w-4" aria-hidden />}
          </button>
        </div>
      </div>
    </form>
  );
}
