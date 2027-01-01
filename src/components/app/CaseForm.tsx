'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, CircleAlert, LoaderCircle, Plus, X } from 'lucide-react';
import { ApiClientError, apiFetch, errorMessage, fieldErrorsFrom } from '@/lib/client';
import { caseFieldsSchema } from '@/lib/schemas';
import { MicButton } from '@/components/stt/MicButton';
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
    <em className="field-error" id={id} role="alert">
      {message}
    </em>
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
    <form onSubmit={onSubmit} noValidate className={`case-form ${className}`}>
      {errorList.length > 0 && (
        <div id="case-form-error" className="auth-error" role="alert">
          {errors.form ? (
            typeof errors.form === 'string' && errors.form
          ) : (
            <>
              <p className="form-error-title">A few answers need attention before this can be filed:</p>
              <ul>
                {errorList.map(([key, message]) => (
                  <li key={key}>{message}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      <div className="intake-layout">
        {/* ── 01–03 · The filing ─────────────────────────────────────────── */}
        <div className="form-section intake-brief">
          <span>01 / THE FILING</span>
          <h2>Describe the idea.</h2>
          <div className="form-grid">
            <label className="wide">
              Case title *
              <span className="stt-field">
                <input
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
                <MicButton value={title} onChange={setTitle} maxLength={120} label="Dictate the case title" />
              </span>
              <small className="form-hint">A short docket name — 3 to 120 characters.</small>
              <FieldError id="case-title-error" message={titleError} />
            </label>

            <label className="wide">
              One-liner *
              <span className="stt-field">
                <input
                  value={oneLiner}
                  onChange={(e) => {
                    setOneLiner(e.target.value);
                    clearError('one_liner');
                  }}
                  maxLength={280}
                  placeholder="One sentence: who it is for and what it does."
                  aria-invalid={errors.one_liner ? 'true' : undefined}
                  aria-describedby={errors.one_liner ? 'case-one-liner-error' : undefined}
                  required
                />
                <MicButton value={oneLiner} onChange={setOneLiner} maxLength={280} label="Dictate the one-liner" />
              </span>
              <small className="form-hint">
                This appears at the top of the sealed report. <em className="form-count">{oneLiner.length}/280</em>
              </small>
              <FieldError id="case-one-liner-error" message={errors.one_liner} />
            </label>

            <label className="wide">
              Description *
              <span className="stt-field">
                <textarea
                  rows={6}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    clearError('description');
                  }}
                  maxLength={5000}
                  placeholder="How it works, what problem it solves, what you would build first, and anything you already know about the market."
                  aria-invalid={errors.description ? 'true' : undefined}
                  aria-describedby={errors.description ? 'case-description-error' : undefined}
                  required
                />
                <MicButton
                  value={description}
                  onChange={setDescription}
                  maxLength={5000}
                  label="Dictate the description"
                />
              </span>
              <small className="form-hint">
                The hearing reads this to form its hypotheses and riskiest assumption.{' '}
                <em className="form-count">{description.length}/5000</em>
              </small>
              <FieldError id="case-description-error" message={errors.description} />
            </label>
          </div>

          <span className="form-group-label">02 / CUSTOMER & MONEY</span>
          <div className="form-grid">
            <label className="wide">
              Who is the paying customer? *
              <span className="stt-field">
                <input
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
                <MicButton value={customer} onChange={setCustomer} maxLength={300} label="Dictate the customer" />
              </span>
              <small className="form-hint">Clear buyer language makes the evidence searches sharper.</small>
              <FieldError id="case-customer-error" message={errors.customer} />
            </label>

            <label>
              How does it make money? *
              <input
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
            </label>

            <label>
              Price point
              <input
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
            </label>

            <label>
              Stage
              <input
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
            </label>

            <label>
              Where will you sell first?
              <input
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
            </label>
          </div>

          <span className="form-group-label">03 / ADVANTAGE, LINKS & NOTES</span>
          <div className="form-grid">
            <label className="wide">
              Founder advantage
              <span className="stt-field">
                <textarea
                  rows={3}
                  value={founderAdvantage}
                  onChange={(e) => {
                    setFounderAdvantage(e.target.value);
                    clearError('founder_advantage');
                  }}
                  maxLength={1000}
                  placeholder="Why you? Domain expertise, distribution, proprietary data, unfair access…"
                  aria-invalid={errors.founder_advantage ? 'true' : undefined}
                />
                <MicButton
                  value={founderAdvantage}
                  onChange={setFounderAdvantage}
                  maxLength={1000}
                  label="Dictate the founder advantage"
                />
              </span>
              <FieldError id="case-founder_advantage-error" message={errors.founder_advantage} />
            </label>

            <label className="wide">
              Your links (optional) <em className="form-count">{links.filter((l) => l.trim()).length}/{linkCap}</em>
              {links.length === 0 ? (
                <button type="button" className="button button-secondary form-link-add" onClick={addLink}>
                  <Plus size={14} aria-hidden /> Add a link
                </button>
              ) : (
                <span className="form-links">
                  {links.map((link, i) => (
                    <span className="form-link-row" key={i}>
                      <input
                        type="url"
                        inputMode="url"
                        value={link}
                        onChange={(e) => updateLink(i, e.target.value)}
                        maxLength={600}
                        placeholder="https://your landing page, demo, deck or repo"
                        aria-label={`Link ${i + 1}`}
                        aria-invalid={errors.links ? 'true' : undefined}
                      />
                      <button
                        type="button"
                        className="button button-quiet"
                        onClick={() => removeLink(i)}
                        aria-label={`Remove link ${i + 1}`}
                      >
                        <X size={14} aria-hidden />
                      </button>
                    </span>
                  ))}
                  {links.length < linkCap && (
                    <button type="button" className="button button-secondary form-link-add" onClick={addLink}>
                      <Plus size={14} aria-hidden /> Add another link
                    </button>
                  )}
                </span>
              )}
              <FieldError id="case-links-error" message={errors.links} />
              <small className="form-hint">
                Auditova fetches each link securely and adds it to the evidence docket as your own submission. Public
                http(s) URLs only.
              </small>
            </label>

            <label className="wide">
              Private notes (optional) <em className="form-count">{notes.length}/{notesLimit}</em>
              <span className="stt-field">
                <textarea
                  rows={3}
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    clearError('notes');
                  }}
                  maxLength={notesLimit}
                  placeholder="Anything else the court should know — previous tests, conversations, constraints. Not required."
                  aria-invalid={errors.notes ? 'true' : undefined}
                />
                <MicButton value={notes} onChange={setNotes} maxLength={notesLimit} label="Dictate private notes" />
              </span>
              <FieldError id="case-notes-error" message={errors.notes} />
            </label>
          </div>
        </div>

        {/* ── Aside · research boundary ───────────────────────────────────── */}
        <aside className="form-section intake-scope">
          <span>RESEARCH BOUNDARY</span>
          <h2>Before filing.</h2>
          <dl className="intake-facts">
            <div>
              <dt>AUDITS REMAINING</dt>
              <dd>{auditsRemaining}</dd>
            </div>
            <div>
              <dt>LINKS ALLOWED</dt>
              <dd>{linkCap}</dd>
            </div>
            <div>
              <dt>NOTES LIMIT</dt>
              <dd>{notesLimit} CHARS</dd>
            </div>
            <div>
              <dt>HEARINGS PER CASE</dt>
              <dd>UNLIMITED</dd>
            </div>
          </dl>
          <p>
            Tap the microphone inside any major field to dictate instead of typing — transcription runs entirely in
            your browser and never leaves this device.
          </p>
          {mode === 'create' ? (
            <p>
              Filing is free. Opening a hearing uses one audit from your period allowance; a failed or cancelled
              hearing is refunded automatically.
            </p>
          ) : (
            <p>
              Saving changes does not alter hearings that have already been sealed — each hearing keeps the filing it
              was given.
            </p>
          )}
        </aside>
      </div>

      {/* ── Submit bar ─────────────────────────────────────────────────────── */}
      <div className="form-actions case-form-actions">
        {mode === 'create' ? (
          <label className="check-label case-hearing-toggle">
            <input
              type="checkbox"
              checked={openHearing && canRunAudit}
              disabled={!canRunAudit}
              onChange={(e) => setOpenHearing(e.target.checked)}
            />
            <span>
              <strong>Open a hearing as soon as this is filed.</strong>{' '}
              {canRunAudit
                ? `Uses 1 of your ${auditsRemaining} remaining audit${auditsRemaining === 1 ? '' : 's'} this period.`
                : 'You have no audits left this period — file now and open the hearing after the period resets or after upgrading.'}
            </span>
          </label>
        ) : (
          <p className="case-edit-note">
            <CircleAlert size={13} aria-hidden /> Changes apply to future hearings only.
          </p>
        )}
        <span className="case-form-buttons">
          <Link
            href={mode === 'edit' && initial?.id ? `/app/cases/${initial.id}` : '/app'}
            className="button button-secondary"
            aria-disabled={busy}
          >
            Cancel
          </Link>
          <button type="submit" className="button" disabled={busy}>
            {busy ? <Spinner /> : null}
            {busy ? 'Filing…' : submitLabel}
            {!busy && <ArrowRight size={15} aria-hidden />}
          </button>
        </span>
      </div>
    </form>
  );
}
