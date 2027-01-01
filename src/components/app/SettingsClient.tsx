'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, KeyRound, LoaderCircle, MailCheck, ShieldAlert, Trash2, TriangleAlert } from 'lucide-react';
import { apiFetch, errorMessage } from '@/lib/client';
import { FormError, FormSuccess } from '@/components/auth/AuthShell';

function Spinner() {
  return <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />;
}

export function PasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setDone(null);
    if (hasPassword && !current) return setError('Enter your current password.');
    if (next.length < 8) return setError('New password must be at least 8 characters.');
    if (next !== confirm) return setError('The two new passwords do not match.');
    setBusy(true);
    try {
      const res = await apiFetch<{ message?: string }>('/api/auth/password', {
        method: 'POST',
        body: { current_password: current, new_password: next },
      });
      setDone(res.message ?? 'Password updated.');
      setCurrent('');
      setNext('');
      setConfirm('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <FormError message={error} />
      <FormSuccess message={done} />
      {hasPassword && (
        <div>
          <label htmlFor="pw-current" className="label">
            Current password
          </label>
          <input
            id="pw-current"
            type="password"
            className="input"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="pw-new" className="label">
            {hasPassword ? 'New password' : 'Set a password'}
          </label>
          <input
            id="pw-new"
            type="password"
            className="input"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            minLength={8}
            required
          />
        </div>
        <div>
          <label htmlFor="pw-confirm" className="label">
            Confirm new password
          </label>
          <input
            id="pw-confirm"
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
      <button type="submit" className="btn btn-dark" disabled={busy}>
        {busy ? <Spinner /> : <KeyRound className="h-4 w-4" aria-hidden />}
        {busy ? 'Saving…' : hasPassword ? 'Change password' : 'Set password'}
      </button>
      <p className="hint">
        {hasPassword
          ? 'Changing your password signs out every other session. This device stays signed in.'
          : 'You signed up with Google. Setting a password lets you sign in with email as well.'}
      </p>
    </form>
  );
}

export function ResendVerification({ email }: { email: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function send() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const res = await apiFetch<{ message?: string; already_verified?: boolean }>('/api/auth/resend-verification', {
        method: 'POST',
        body: {},
      });
      if (res.already_verified) {
        window.location.reload();
        return;
      }
      setDone(res.message ?? `Verification email sent to ${email}.`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-[4px] border border-brass/40 bg-brass/[0.07] p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <MailCheck className="mt-0.5 h-4 w-4 shrink-0 text-brass-dark" aria-hidden />
          <div>
            <p className="text-sm font-semibold text-ink">Verify your email address</p>
            <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
              This deployment asks for a verified email before opening hearings. We sent a link to {email}.
            </p>
          </div>
        </div>
        <button type="button" onClick={send} disabled={busy} className="btn btn-dark btn-sm shrink-0">
          {busy ? <Spinner /> : <MailCheck className="h-3.5 w-3.5" aria-hidden />}
          {busy ? 'Sending…' : 'Resend email'}
        </button>
      </div>
      {error && <p role="alert" className="mt-2 text-xs text-oxblood">{error}</p>}
      {done && <p role="status" className="mt-2 text-xs text-forest">{done}</p>}
    </div>
  );
}

export function AccountExportButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function download() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/account/export', { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) {
        let message = `Export failed (HTTP ${res.status}).`;
        try {
          const data = (await res.json()) as { error?: { message?: string } };
          if (data?.error?.message) message = data.error.message;
        } catch {
          // keep the generic message
        }
        throw new Error(message);
      }
      const blob = await res.blob();
      const disposition = res.headers.get('content-disposition') ?? '';
      const match = /filename="([^"]+)"/.exec(disposition);
      const filename = match?.[1] ?? 'auditova-account.json';
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <button type="button" onClick={download} disabled={busy} className="btn btn-outline">
        {busy ? <Spinner /> : <Download className="h-4 w-4" aria-hidden />}
        {busy ? 'Preparing export…' : 'Download my data (JSON)'}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-xs text-oxblood">
          {error}
        </p>
      )}
    </div>
  );
}

export function DeleteAccountForm({ hasPassword, planName }: { hasPassword: boolean; planName: string }) {
  const router = useRouter();
  const [confirmText, setConfirmText] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const armed = confirmText.trim().toUpperCase() === 'DELETE';

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (!armed) return setError('Type DELETE to confirm.');
    if (hasPassword && !password) return setError('Enter your password to confirm.');
    setBusy(true);
    try {
      await apiFetch('/api/account/delete', { method: 'POST', body: { password } });
      router.push('/');
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="flex items-start gap-2.5 rounded-[4px] border border-oxblood/25 bg-oxblood/[0.05] p-4 text-sm leading-relaxed text-ink-soft">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-oxblood" aria-hidden />
        <div>
          <p className="font-semibold text-oxblood">This cannot be undone.</p>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            Deleting your account permanently removes your cases, hearings, sealed reports, evidence dossiers and
            sessions. Public share links stop working immediately. {planName !== 'Free' && (
              <>You are on the {planName} plan — cancel any active subscription in the billing portal before deleting, or the deletion will be refused while Paddle billing is still active.</>
            )}
            {planName === 'Free' && 'Download an account export first if you want to keep a copy.'}
          </p>
        </div>
      </div>

      {error && <FormError message={error} />}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="delete-confirm" className="label">
            Type <span className="mono text-oxblood">DELETE</span> to confirm
          </label>
          <input
            id="delete-confirm"
            className="input"
            autoComplete="off"
            placeholder="DELETE"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            aria-invalid={confirmText.length > 0 && !armed ? 'true' : undefined}
          />
        </div>
        {hasPassword && (
          <div>
            <label htmlFor="delete-password" className="label">
              Your password
            </label>
            <input
              id="delete-password"
              type="password"
              className="input"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
        )}
      </div>

      <button type="submit" className="btn btn-primary" disabled={busy || !armed || (hasPassword && !password)}>
        {busy ? <Spinner /> : <Trash2 className="h-4 w-4" aria-hidden />}
        {busy ? 'Deleting account…' : 'Delete my account permanently'}
      </button>
      {!armed && (
        <p className="flex items-center gap-1.5 text-xs text-ink-muted">
          <TriangleAlert className="h-3.5 w-3.5" aria-hidden /> The button unlocks once you type DELETE.
        </p>
      )}
    </form>
  );
}
