"use client";

import { ArrowRight, CircleCheck } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { publicApi } from "@/lib/public-api";
import { ApiError } from "@/lib/api";

type Campaign = {
  slug: string;
  revision: number;
  problemStatement: string;
  proposedOutcome: string;
  qualificationQuestion: string;
  responseOptions: string[];
  allowFeedback: boolean;
  allowEmail: boolean;
  allowExplicitCountry: boolean;
  privacyUrl: string;
};

export function PublicValidationForm({ slug }: { slug: string }) {
  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [response, setResponse] = useState("");
  const [feedback, setFeedback] = useState("");
  const [email, setEmail] = useState("");
  const [contactConsent, setContactConsent] = useState(false);
  const [country, setCountry] = useState("");
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const submission = useRef<{ body: string; idempotencyKey: string } | null>(null);

  useEffect(() => {
    let active = true;
    void publicApi<Campaign>(`validation/${slug}`).then((data) => {
      if (active) setCampaign(data);
    }).catch((requestError: unknown) => {
      if (active) setError(requestError instanceof ApiError ? requestError.message : "This validation page is unavailable.");
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [slug]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setError("");
    const body = JSON.stringify({
      response,
      feedback: feedback || undefined,
      email: email || undefined,
      country: country || undefined,
      contactConsent,
    });
    if (!submission.current || submission.current.body !== body) {
      submission.current = { body, idempotencyKey: crypto.randomUUID() };
    }

    setSubmitting(true);
    try {
      await publicApi(`validation/${slug}/responses`, {
        method: "POST",
        body,
      }, submission.current.idempotencyKey);
      setSubmitted(true);
    } catch (requestError: unknown) {
      setError(requestError instanceof ApiError ? requestError.message : "Your response could not be submitted.");
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) return <main className="auditova-root public-validation-page"><p className="section-intro">Loading validation page...</p></main>;
  if (!campaign) return <main className="auditova-root public-validation-page"><p className="auth-error" role="alert">{error || "Validation page not found."}</p></main>;
  if (submitted) return <main className="auditova-root public-validation-page"><section className="public-validation-frame"><CircleCheck size={34} /><span className="public-validation-kicker">RESPONSE RECORDED</span><h1>Thank you for contributing evidence.</h1><p>Your response is recorded separately from any optional contact consent.</p></section></main>;

  return (
    <main className="auditova-root public-validation-page">
      <form className="public-validation-frame" onSubmit={submit} aria-busy={submitting}>
        <span className="public-validation-kicker">
          INDEPENDENT VALIDATION PAGE / REVISION {campaign.revision}
        </span>
        <h1>{campaign.problemStatement}</h1>
        <p>{campaign.proposedOutcome}</p>
        <label>
          {campaign.qualificationQuestion}
          <select required disabled={submitting} value={response} onChange={(event) => setResponse(event.target.value)}>
            <option value="" disabled>Select one response</option>
            {campaign.responseOptions.map((option) => <option key={option} value={option}>{option}</option>)}
          </select>
        </label>
        {campaign.allowFeedback && (
          <label>
            Optional feedback
            <textarea disabled={submitting} value={feedback} onChange={(event) => setFeedback(event.target.value)} placeholder="What is difficult about this workflow today?" rows={4} />
          </label>
        )}
        {campaign.allowEmail && (
          <label className="optional-email">
            Email (optional)
            <input disabled={submitting} type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@company.com" />
            <span><input disabled={submitting} type="checkbox" checked={contactConsent} onChange={(event) => setContactConsent(event.target.checked)} /> I agree to receive follow-up about this research. This is separate from my response.</span>
          </label>
        )}
        {campaign.allowExplicitCountry && (
          <label>
            Country (optional)
            <input disabled={submitting} value={country} onChange={(event) => setCountry(event.target.value.toUpperCase().slice(0, 2))} placeholder="US" maxLength={2} />
          </label>
        )}
        {error && <p className="auth-error" role="alert">{error}</p>}
        <button type="submit" className="button button-primary" disabled={submitting}>
          {submitting ? "Submitting response" : "Submit response"} <ArrowRight size={15} />
        </button>
        <small>We collect only what you submit. <a href={campaign.privacyUrl} target="_blank" rel="noreferrer">Privacy</a></small>
      </form>
    </main>
  );
}
