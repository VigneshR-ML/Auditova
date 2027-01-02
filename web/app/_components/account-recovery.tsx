"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { getSupabaseBrowserClient, isSupabaseConfigured } from "@/lib/supabase/client";
import { ArrowLeft } from "lucide-react";
import { Button, Logo } from "./auditova-ui";

export function AccountRecovery({ reset = false }: { reset?: boolean }) {
  const configured = isSupabaseConfigured();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [resend, setResend] = useState(false);
  const [ready, setReady] = useState(!reset);
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);
  const [cloudsPaused, setCloudsPaused] = useState(false);
  const inFlight = useRef(false);

  useEffect(() => {
    if (!reset || !configured) return;
    let active = true;
    void getSupabaseBrowserClient().auth.getUser().then(({ data, error }) => {
      if (!active) return;
      if (new URLSearchParams(window.location.search).get("error") === "expired") {
        setError("This recovery link has expired. Request a new email below.");
        return;
      }
      setReady(Boolean(data.user && !error));
      if (error || !data.user) setError("This recovery link has expired. Request a new email below.");
    }).catch(() => {
      if (active) setError("We could not check your recovery link. Reload or request a new email.");
    });
    return () => { active = false; };
  }, [reset, configured]);

  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || !configured || !ready || cooldown || complete) return;
    setError("");
    setNotice("");
    if (reset && password !== confirmation) {
      setError("The passwords do not match.");
      return;
    }
    inFlight.current = true;
    setBusy(true);
    try {
      const auth = getSupabaseBrowserClient().auth;
      const origin = window.location.origin;
      const result = reset
        ? await auth.updateUser({ password })
        : resend
          ? await auth.resend({ type: "signup", email: email.trim(), options: { emailRedirectTo: `${origin}/auth/callback` } })
          : await auth.resetPasswordForEmail(email.trim(), { redirectTo: `${origin}/auth/callback?next=/auth/reset` });
      if (result.error) {
        setError("We could not complete that request. Please wait a minute and try again.");
        if (!reset) setCooldown(60);
        return;
      }
      if (reset) {
        setPassword("");
        setConfirmation("");
        setComplete(true);
        setNotice("Your password has been updated.");
      } else {
        setCooldown(60);
        setNotice("If this address is eligible, an email is on its way. Check your inbox and spam folder. Open the link in this browser.");
      }
    } catch {
      setError("We could not connect. Your details are still here. Please try again.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <div className="auditova-root" data-theme="light">
    <main className="auth-page">
      <section className="auth-principle">
        <span className={`auth-clouds${cloudsPaused ? " is-paused" : ""}`} aria-hidden="true"><i /><i /><i /></span>
        <Link href="/" className="auth-brand" aria-label="Auditova home"><Logo /></Link>
        <div className="auth-story"><span className="auth-kicker">YOUR PRIVATE RESEARCH</span><h2>Back to your<br /><em>next question.</em></h2><p>Recover access to your cases, evidence and report history.</p></div>
        <small>KEEP THE CURIOSITY. CHECK THE EVIDENCE.</small>
        <button type="button" className="auth-motion-toggle" aria-pressed={cloudsPaused} onClick={() => setCloudsPaused(!cloudsPaused)}>
          {cloudsPaused ? "Resume clouds" : "Pause clouds"}
        </button>
      </section>
      <section className="auth-form-panel">
        <Link href="https://app.auditova.cloud/" className="back-link"><ArrowLeft size={15} /> Back to sign in</Link>
        <div className="auth-form">
          <h1>{reset ? "Set a new password." : resend ? "Confirm your account." : "Recover your account."}</h1>
          <p>{reset ? "Use a password of at least 8 characters." : "Enter the email address you used for Auditova."}</p>
          {!configured && <p className="auth-error" role="alert">Authentication is not configured for this environment.</p>}
          {error && <p className="auth-error" role="alert">{error}</p>}
          {notice && <p className="auth-notice" role="status">{notice}</p>}
          {reset && !ready && !error && configured && <p role="status">Checking your recovery link…</p>}
          {complete ? <Link className="button" href="/w/_?tab=docket">Open your docket</Link> : <form onSubmit={submit} aria-busy={busy}>
            {reset ? <>
              <label>New password<input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} disabled={busy || !ready} /></label>
              <label>Confirm new password<input type="password" required minLength={8} autoComplete="new-password" value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={busy || !ready} /></label>
            </> : <label>Email<input type="email" required autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} disabled={busy} /></label>}
            <Button type="submit" disabled={!configured || !ready || busy || cooldown > 0}>{busy ? "Sending…" : cooldown ? `Try again in ${cooldown}s` : reset ? "Update password" : resend ? "Resend confirmation" : "Send recovery email"}</Button>
          </form>}
          {!reset && <p className="auth-switch"><button type="button" disabled={busy || cooldown > 0} onClick={() => { setResend(!resend); setError(""); setNotice(""); }}>{resend ? "Reset your password instead" : "Need a new account confirmation email?"}</button></p>}
          {reset && !complete && <p><Link href="/auth/recovery">Request a new recovery email</Link></p>}
        </div>
      </section>
    </main>
  </div>;
}
