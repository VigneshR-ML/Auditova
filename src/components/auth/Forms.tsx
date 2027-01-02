'use client';

import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, Eye, EyeOff, LoaderCircle } from 'lucide-react';
import { apiFetch, errorMessage } from '@/lib/client';
import { FormError, FormSuccess } from './AuthShell';

function Spinner() {
  return <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />;
}

function PasswordInput({
  id,
  label,
  value,
  onChange,
  autoComplete,
  placeholder,
  minLength,
  hint,
  disabled,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (next: string) => void;
  autoComplete: string;
  placeholder?: string;
  minLength?: number;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <div className="auth-password-field">
        <input
          id={id}
          required
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder ?? '••••••••••••'}
          autoComplete={autoComplete}
          minLength={minLength}
          disabled={disabled}
          aria-describedby={hint ? `${id}-hint` : undefined}
        />
        <button
          type="button"
          aria-label={visible ? 'Hide password' : 'Show password'}
          aria-pressed={visible}
          onClick={() => setVisible((v) => !v)}
          tabIndex={-1}
        >
          {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </div>
      {hint ? (
        <small id={`${id}-hint`} className="auth-field-hint">
          {hint}
        </small>
      ) : null}
    </>
  );
}

// ── Login ────────────────────────────────────────────────────────────────────

export function LoginForm({ demo }: { demo?: { email: string; password: string } | null }) {
  const router = useRouter();
  const [email, setEmail] = useState(demo?.email ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordId = useId();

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
    <form onSubmit={onSubmit} aria-busy={busy} noValidate>
      <FormError message={error} />
      <label htmlFor="login-email">Email</label>
      <input
        id="login-email"
        type="email"
        autoComplete="email"
        placeholder="you@company.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        disabled={busy}
      />
      <PasswordInput
        id={passwordId}
        label="Password"
        value={password}
        onChange={setPassword}
        autoComplete="current-password"
        placeholder="Your password"
        disabled={busy}
      />
      <Link href="/forgot" className="form-link">
        Forgot your password?
      </Link>
      <button type="submit" className="button" disabled={busy}>
        {busy ? <Spinner /> : null}
        {busy ? 'Signing in…' : 'Sign in'} <ArrowRight size={15} aria-hidden />
      </button>
      {demo && (
        <p className="auth-notice demo-credentials">
          <span>
            <strong>Local demo account.</strong> {demo.email} · {demo.password}
          </span>
          <button
            type="button"
            className="form-link"
            onClick={() => {
              setEmail(demo.email);
              setPassword(demo.password);
              setError(null);
            }}
          >
            Fill credentials
          </button>
        </p>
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
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordId = useId();
  const confirmId = useId();

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (name.trim().length === 0) return setError('Tell us what to call you.');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return setError('Enter a valid email address.');
    if (password.length < 8) return setError('Password must be at least 8 characters.');
    if (password !== confirm) return setError('The two passwords do not match.');
    if (!accepted) return setError('Please agree to the Terms and acknowledge the Privacy Policy.');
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
    <form onSubmit={onSubmit} aria-busy={busy} noValidate>
      <FormError message={error} />
      <label htmlFor="signup-name">Your name</label>
      <input
        id="signup-name"
        type="text"
        autoComplete="name"
        placeholder="Ada Founder"
        value={name}
        onChange={(e) => setName(e.target.value)}
        required
        disabled={busy}
      />
      <label htmlFor="signup-email">Work email</label>
      <input
        id="signup-email"
        type="email"
        autoComplete="email"
        placeholder="you@company.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        disabled={busy}
      />
      <PasswordInput
        id={passwordId}
        label="Password"
        value={password}
        onChange={setPassword}
        autoComplete="new-password"
        placeholder="At least 8 characters"
        minLength={8}
        hint="Use at least 8 characters."
        disabled={busy}
      />
      <PasswordInput
        id={confirmId}
        label="Confirm password"
        value={confirm}
        onChange={setConfirm}
        autoComplete="new-password"
        placeholder="Repeat it"
        disabled={busy}
      />
      <label className="auth-legal-consent">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(e) => setAccepted(e.target.checked)}
          required
          disabled={busy}
        />
        <span>
          I agree to the <Link href="/terms" target="_blank" rel="noreferrer">Terms</Link> and acknowledge the{' '}
          <Link href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</Link> (open in new tabs).
        </span>
      </label>
      <button type="submit" className="button" disabled={busy}>
        {busy ? <Spinner /> : null}
        {busy ? 'Opening your docket…' : 'Create account'} <ArrowRight size={15} aria-hidden />
      </button>
      <p className="auth-field-hint">
        Free includes 1 limited hearing a month on up to 2 active cases. No card required.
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
      <div className="auth-stack">
        <FormSuccess message={sent} />
        <p className="auth-field-hint">
          The link expires in 60 minutes and can be used once. In local development without a mail provider, the
          message is written to the <span className="mono text-xs">email_outbox</span> table instead of sent.
        </p>
        <Link href="/login" className="button button-secondary">
          Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} aria-busy={busy} noValidate>
      <FormError message={error} />
      <label htmlFor="forgot-email">Email</label>
      <input
        id="forgot-email"
        type="email"
        autoComplete="email"
        placeholder="you@company.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        disabled={busy}
      />
      <button type="submit" className="button" disabled={busy}>
        {busy ? <Spinner /> : null}
        {busy ? 'Sending…' : 'Send reset link'} <ArrowRight size={15} aria-hidden />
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
  const passwordId = useId();
  const confirmId = useId();

  if (!token) {
    return (
      <div className="auth-stack">
        <FormError message="This reset link is missing its token." />
        <Link href="/forgot" className="button">
          Request a new link
        </Link>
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
      <div className="auth-stack">
        <FormSuccess message={done} />
        <p className="auth-field-hint">For safety, every existing session was signed out.</p>
        <Link href="/login" className="button">
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} aria-busy={busy} noValidate>
      <FormError message={error} />
      <PasswordInput
        id={passwordId}
        label="New password"
        value={password}
        onChange={setPassword}
        autoComplete="new-password"
        placeholder="At least 8 characters"
        minLength={8}
        hint="Use at least 8 characters."
        disabled={busy}
      />
      <PasswordInput
        id={confirmId}
        label="Confirm new password"
        value={confirm}
        onChange={setConfirm}
        autoComplete="new-password"
        placeholder="Repeat it"
        disabled={busy}
      />
      <button type="submit" className="button" disabled={busy}>
        {busy ? <Spinner /> : null}
        {busy ? 'Updating…' : 'Set new password'} <ArrowRight size={15} aria-hidden />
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
        <p className="auth-notice inline-flex items-center gap-2" role="status">
          <Spinner /> Checking your verification link…
        </p>
      );
    }
    if (state === 'done') {
      return (
        <div className="auth-stack">
          <FormSuccess message="Email verified. Your docket is open." />
          <Link href="/app" className="button">
            Go to your docket <ArrowRight size={15} aria-hidden />
          </Link>
        </div>
      );
    }
    return (
      <div className="auth-stack">
        <FormError message={error ?? 'This verification link is invalid or has expired.'} />
        <Link href="/verify?pending=1" className="button button-secondary">
          Send a new verification email
        </Link>
        <Link href="/login" className="button button-quiet">
          Back to sign in
        </Link>
      </div>
    );
  }

  if (pending) {
    return (
      <div className="auth-stack">
        <FormError message={error} />
        <FormSuccess message={notice} />
        <p className="auth-field-hint">
          {email ? (
            <>
              We need to confirm <strong>{email}</strong> before you can open a hearing.
            </>
          ) : (
            'Confirm your email address before you can open a hearing.'
          )}{' '}
          Click the link in the email we sent, then come back here.
        </p>
        <button type="button" className="button" onClick={resend} disabled={busy}>
          {busy ? <Spinner /> : null}
          {busy ? 'Sending…' : 'Resend verification email'}
        </button>
        <button type="button" className="button button-quiet" onClick={logout}>
          Sign out
        </button>
      </div>
    );
  }

  return (
    <div className="auth-stack">
      <p className="auth-field-hint">
        Open the verification link from your email on this device. If you are already signed in, you can request a
        fresh email from the pending verification screen.
      </p>
      <Link href="/login" className="button">
        Sign in
      </Link>
      <Link href="/verify?pending=1" className="button button-secondary">
        Resend verification email
      </Link>
    </div>
  );
}
