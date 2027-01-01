'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { LoaderCircle } from 'lucide-react';
import { apiFetch, errorMessage } from '@/lib/client';
import { FormError, FormSuccess } from './AuthShell';

function Spinner() {
  return <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />;
}

// ── Login ────────────────────────────────────────────────────────────────────

export function LoginForm({ demo }: { demo?: { email: string; password: string } | null }) {
  const router = useRouter();
  const [email, setEmail] = useState(demo?.email ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter your email and password.');
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch<{ requires_verification: boolean }>('/api/auth/login', {
        method: 'POST',
        body: { email, password },
      });
      router.push(res.requires_verification ? '/verify?pending=1' : '/app');
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <FormError message={error} />
      <div>
        <label htmlFor="login-email" className="label">Email</label>
        <input
          id="login-email"
          type="email"
          className="input"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <div>
        <div className="flex items-baseline justify-between">
          <label htmlFor="login-password" className="label">Password</label>
          <Link href="/forgot" className="text-xs font-medium text-oxblood hover:underline">Forgot password?</Link>
        </div>
        <input
          id="login-password"
          type="password"
          className="input"
          autoComplete="current-password"
          placeholder="Your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </div>
      <button type="submit" className="btn btn-primary w-full" disabled={busy}>
        {busy ? <Spinner /> : null}
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
      {demo && (
        <div className="rounded-[3px] border border-rule bg-parchment/70 p-3 text-xs leading-relaxed text-ink-muted">
          <span className="font-semibold text-ink">Local demo account.</span> {demo.email} · {demo.password}
          <button
            type="button"
            className="ml-2 font-semibold text-oxblood underline underline-offset-2"
            onClick={() => {
              setEmail(demo.email);
              setPassword(demo.password);
              setError(null);
            }}
          >
            Fill credentials
          </button>
        </div>
      )}
    </form>
  );
}

// ── Signup ───────────────────────────────────────────────────────────────────

export function SignupForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (name.trim().length === 0) return setError('Tell us what to call you.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Enter a valid email address.');
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      const res = await apiFetch<{ requires_verification: boolean }>('/api/auth/signup', {
        method: 'POST',
        body: { name, email, password },
      });
      router.push(res.requires_verification ? '/verify?pending=1' : '/app');
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <FormError message={error} />
      <div>
        <label htmlFor="signup-name" className="label">Your name</label>
        <input
          id="signup-name"
          type="text"
          className="input"
          autoComplete="name"
          placeholder="Ada Founder"
          value={name}
          onChange={(e) => setName(e.target.value)}
          required
        />
      </div>
      <div>
        <label htmlFor="signup-email" className="label">Work email</label>
        <input
          id="signup-email"
          type="email"
          className="input"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="signup-password" className="label">Password</label>
          <input
            id="signup-password"
            type="password"
            className="input"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
          />
        </div>
        <div>
          <label htmlFor="signup-confirm" className="label">Confirm password</label>
          <input
            id="signup-confirm"
            type="password"
            className="input"
            autoComplete="new-password"
            placeholder="Repeat it"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
          />
        </div>
      </div>
      <button type="submit" className="btn btn-primary w-full" disabled={busy}>
        {busy ? <Spinner /> : null}
        {busy ? 'Opening your docket…' : 'Open my docket'}
      </button>
      <p className="text-xs leading-relaxed text-ink-muted">
        Free includes 3 hearings a month on up to 2 active cases. No card required. By continuing you agree to our{' '}
        <Link href="/terms" className="link">Terms</Link> and <Link href="/privacy" className="link">Privacy Policy</Link>.
      </p>
    </form>
  );
}

// ── Forgot password ──────────────────────────────────────────────────────────

export function ForgotForm() {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Enter a valid email address.');
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/forgot', { method: 'POST', body: { email } });
      setSent(res.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <div className="space-y-4">
        <FormSuccess message={sent} />
        <p className="text-sm leading-relaxed text-ink-muted">
          The link expires in 60 minutes and can be used once. In local development without a mail provider, the
          message is written to the <span className="mono text-xs">email_outbox</span> table instead of sent.
        </p>
        <Link href="/login" className="btn btn-outline w-full">Back to sign in</Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <FormError message={error} />
      <div>
        <label htmlFor="forgot-email" className="label">Email</label>
        <input
          id="forgot-email"
          type="email"
          className="input"
          autoComplete="email"
          placeholder="you@company.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
      </div>
      <button type="submit" className="btn btn-primary w-full" disabled={busy}>
        {busy ? <Spinner /> : null}
        {busy ? 'Sending…' : 'Send reset link'}
      </button>
    </form>
  );
}

// ── Reset password ───────────────────────────────────────────────────────────

export function ResetForm({ token }: { token: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!token) {
    return (
      <div className="space-y-4">
        <FormError message="This reset link is missing its token." />
        <Link href="/forgot" className="btn btn-primary w-full">Request a new link</Link>
      </div>
    );
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      const res = await apiFetch<{ message: string }>('/api/auth/reset', { method: 'POST', body: { token, password } });
      setDone(res.message);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="space-y-4">
        <FormSuccess message={done} />
        <p className="text-sm leading-relaxed text-ink-muted">
          For safety, every existing session was signed out.
        </p>
        <Link href="/login" className="btn btn-primary w-full">Sign in</Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <FormError message={error} />
      <div>
        <label htmlFor="reset-password" className="label">New password</label>
        <input
          id="reset-password"
          type="password"
          className="input"
          autoComplete="new-password"
          placeholder="At least 8 characters"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
        />
      </div>
      <div>
        <label htmlFor="reset-confirm" className="label">Confirm new password</label>
        <input
          id="reset-confirm"
          type="password"
          className="input"
          autoComplete="new-password"
          placeholder="Repeat it"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
      </div>
      <button type="submit" className="btn btn-primary w-full" disabled={busy}>
        {busy ? <Spinner /> : null}
        {busy ? 'Updating…' : 'Set new password'}
      </button>
    </form>
  );
}

// ── Verify email ─────────────────────────────────────────────────────────────

export function VerifyClient({
  token,
  pending = false,
  email,
}: {
  token?: string;
  pending?: boolean;
  email?: string | null;
}) {
  const router = useRouter();
  const started = useRef(false);
  const [state, setState] = useState<'working' | 'done' | 'error' | 'idle'>(token ? 'working' : 'idle');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    apiFetch('/api/auth/verify', { method: 'POST', body: { token } })
      .then(() => setState('done'))
      .catch((err) => {
        setState('error');
        setError(errorMessage(err));
      });
  }, [token]);

  async function resend() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ message?: string; already_verified?: boolean }>('/api/auth/resend-verification', {
        method: 'POST',
        body: {},
      });
      if (res.already_verified) {
        router.push('/app');
        router.refresh();
        return;
      }
      setNotice(res.message ?? 'Verification email sent. Check your inbox.');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // clearing the cookie is best-effort; the redirect still gets the user out of this page
    }
    router.push('/login');
    router.refresh();
  }

  if (token) {
    if (state === 'working') {
      return (
        <div className="flex items-center gap-3 py-2 text-sm text-ink-soft">
          <Spinner /> Checking your verification link…
        </div>
      );
    }
    if (state === 'done') {
      return (
        <div className="space-y-4">
          <FormSuccess message="Email verified. Your docket is open." />
          <Link href="/app" className="btn btn-primary w-full">Go to your docket</Link>
        </div>
      );
    }
    return (
      <div className="space-y-4">
        <FormError message={error ?? 'This verification link is invalid or has expired.'} />
        <Link href="/verify?pending=1" className="btn btn-outline w-full">Send a new verification email</Link>
        <Link href="/login" className="btn btn-ghost w-full">Back to sign in</Link>
      </div>
    );
  }

  if (pending) {
    return (
      <div className="space-y-4">
        <FormError message={error} />
        <FormSuccess message={notice} />
        <p className="text-sm leading-relaxed text-ink-soft">
          {email ? (
            <>
              We need to confirm <strong className="text-ink">{email}</strong> before you can open a hearing.
            </>
          ) : (
            'Confirm your email address before you can open a hearing.'
          )}{' '}
          Click the link in the email we sent, then come back here.
        </p>
        <button type="button" className="btn btn-primary w-full" onClick={resend} disabled={busy}>
          {busy ? <Spinner /> : null}
          {busy ? 'Sending…' : 'Resend verification email'}
        </button>
        <button type="button" className="btn btn-ghost w-full" onClick={logout}>
          Sign out
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-sm leading-relaxed text-ink-soft">
        Open the verification link from your email on this device. If you are already signed in, you can request a
        fresh email from the pending verification screen.
      </p>
      <Link href="/login" className="btn btn-primary w-full">Sign in</Link>
      <Link href="/verify?pending=1" className="btn btn-outline w-full">Resend verification email</Link>
    </div>
  );
}
