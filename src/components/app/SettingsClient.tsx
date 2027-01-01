'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Download, KeyRound, LoaderCircle, MailCheck, Trash2, TriangleAlert } from 'lucide-react';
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
    <form onSubmit={onSubmit} className="settings-form" noValidate>
      <FormError message={error} />
      <FormSuccess message={done} />
      {hasPassword && (
        <label htmlFor="pw-current">
          Current password
          <input
            id="pw-current"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            required
          />
        </label>
      )}
      <div className="settings-section-content">
        <label htmlFor="pw-new">
          {hasPassword ? 'New password' : 'Set a password'}
          <input
            id="pw-new"
            type="password"
            autoComplete="new-password"
            placeholder="At least 8 characters"
            value={next}
            onChange={(e) => setNext(e.target.value)}
            minLength={8}
            required
          />
        </label>
        <label htmlFor="pw-confirm">
          Confirm new password
          <input
            id="pw-confirm"
            type="password"
            autoComplete="new-password"
            placeholder="Repeat it"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
          />
        </label>
      </div>
      <div className="settings-form-foot">
        <button type="submit" className="button" disabled={busy}>
          {busy ? <Spinner /> : <KeyRound size={15} aria-hidden />}
          {busy ? 'Saving…' : hasPassword ? 'Change password' : 'Set password'}
        </button>
        <p className="settings-hint">
          {hasPassword
            ? 'Changing your password signs out every other session. This device stays signed in.'
            : 'You signed up with Google. Setting a password lets you sign in with email as well.'}
        </p>
      </div>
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
    <div className="auth-notice settings-verify" role="status">
      <span>
        <strong>Verify your email address.</strong> This deployment asks for a verified email before opening hearings.
        We sent a link to {email}.
      </span>
      <span className="settings-verify-state">
        <button type="button" onClick={send} disabled={busy} className="button">
          {busy ? <Spinner /> : <MailCheck size={15} aria-hidden />}
          {busy ? 'Sending…' : 'Resend email'}
        </button>
        {error ? (
          <em role="alert">
            <TriangleAlert size={13} aria-hidden /> {error}
          </em>
        ) : null}
        {done ? (
          <em role="status">
            <MailCheck size={13} aria-hidden /> {done}
          </em>
        ) : null}
      </span>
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
    <div className="billing-action">
      <button type="button" onClick={download} disabled={busy} className="button button-secondary">
        {busy ? <Spinner /> : <Download size={15} aria-hidden />}
        {busy ? 'Preparing export…' : 'Download my data (JSON)'}
      </button>
      {error ? (
        <p className="auth-error billing-action-error" role="alert">
          <TriangleAlert size={13} aria-hidden /> {error}
        </p>
      ) : null}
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
    <form onSubmit={onSubmit} className="settings-form" noValidate>
      <div className="danger-panel">
        <b aria-hidden>!</b>
        <p>
          <strong>This cannot be undone.</strong> Deleting your account permanently removes your cases, hearings,
          sealed reports, evidence dossiers and sessions. Public share links stop working immediately.{' '}
          {planName !== 'Free' ? (
            <>
              You are on the {planName} plan — cancel any active subscription in the billing portal before deleting,
              or the deletion will be refused while Paddle billing is still active.
            </>
          ) : (
            'Download an account export first if you want to keep a copy.'
          )}
        </p>
      </div>

      <FormError message={error} />

      <div className="settings-section-content">
        <label htmlFor="delete-confirm">
          Type <em className="danger-word">DELETE</em> to confirm
          <input
            id="delete-confirm"
            autoComplete="off"
            placeholder="DELETE"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            aria-invalid={confirmText.length > 0 && !armed ? 'true' : undefined}
          />
        </label>
        {hasPassword && (
          <label htmlFor="delete-password">
            Your password
            <input
              id="delete-password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
        )}
      </div>

      <div className="settings-form-foot">
        <button type="submit" className="button button-danger" disabled={busy || !armed || (hasPassword && !password)}>
          {busy ? <Spinner /> : <Trash2 size={15} aria-hidden />}
          {busy ? 'Deleting account…' : 'Delete my account permanently'}
        </button>
        {!armed && (
          <p className="settings-hint">
            <TriangleAlert size={13} aria-hidden /> The button unlocks once you type DELETE.
          </p>
        )}
      </div>
    </form>
  );
}
