import { redirect } from 'next/navigation';
import { BadgeCheck, CircleAlert, Database, KeyRound, ShieldAlert, UserRound } from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { requireEmailVerification } from '@/lib/env';
import { getQuotaSnapshot } from '@/lib/usage';
import { fmtDate } from '@/components/report/Section';
import {
  AccountExportButton,
  DeleteAccountForm,
  PasswordForm,
  ResendVerification,
} from '@/components/app/SettingsClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Settings' };

export default async function SettingsPage() {
  const session = await getCurrentSession();
  if (!session) redirect('/login');
  const user = session.user;
  const quota = await getQuotaSnapshot(user.id);
  const needsVerification = requireEmailVerification() && !user.email_verified_at;

  return (
    <div className="container-page max-w-3xl py-8 sm:py-11">
      <header>
        <p className="docket text-brass-dark">Settings</p>
        <h1 className="mt-1.5 text-[2rem] leading-tight sm:text-[2.4rem]">Account &amp; security.</h1>
        <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-ink-soft">
          Your profile, sign-in methods, and the data you control.
        </p>
      </header>

      {needsVerification && (
        <div className="mt-6">
          <ResendVerification email={user.email} />
        </div>
      )}

      {/* Profile */}
      <section className="card mt-6 p-5 sm:p-7" aria-labelledby="profile-heading">
        <div className="flex items-center gap-2">
          <UserRound className="h-4 w-4 text-brass-dark" aria-hidden />
          <h2 id="profile-heading" className="font-display text-xl">
            Profile
          </h2>
        </div>
        <dl className="mt-5 grid gap-x-8 gap-y-4 sm:grid-cols-2">
          <div>
            <dt className="docket-sm text-ink-muted">Name</dt>
            <dd className="mt-1 font-medium text-ink">{user.name || '—'}</dd>
          </div>
          <div>
            <dt className="docket-sm text-ink-muted">Email</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2 font-medium text-ink">
              <span className="break-all">{user.email}</span>
              {user.email_verified_at ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-forest/25 bg-forest/[0.07] px-2 py-0.5 text-[11px] font-semibold text-forest">
                  <BadgeCheck className="h-3 w-3" aria-hidden /> Verified
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-brass/40 bg-brass/[0.08] px-2 py-0.5 text-[11px] font-semibold text-brass-dark">
                  <CircleAlert className="h-3 w-3" aria-hidden /> Unverified
                </span>
              )}
            </dd>
          </div>
          <div>
            <dt className="docket-sm text-ink-muted">Sign-in methods</dt>
            <dd className="mt-1 flex flex-wrap gap-1.5">
              {user.has_password && <span className="pill">Email &amp; password</span>}
              {user.google_linked && <span className="pill">Google</span>}
              {!user.has_password && !user.google_linked && <span className="text-sm text-ink-muted">—</span>}
            </dd>
          </div>
          <div>
            <dt className="docket-sm text-ink-muted">Member since</dt>
            <dd className="mt-1 font-medium text-ink">{fmtDate(user.created_at)}</dd>
          </div>
          <div>
            <dt className="docket-sm text-ink-muted">Plan</dt>
            <dd className="mt-1 font-medium text-ink">
              {quota.limits.name}{' '}
              <span className="font-normal text-ink-muted">
                · {quota.auditsUsed}/{quota.auditsLimit} audits used this period
              </span>
            </dd>
          </div>
        </dl>
      </section>

      {/* Password */}
      <section className="card mt-5 p-5 sm:p-7" aria-labelledby="password-heading">
        <div className="flex items-center gap-2">
          <KeyRound className="h-4 w-4 text-brass-dark" aria-hidden />
          <h2 id="password-heading" className="font-display text-xl">
            {user.has_password ? 'Change password' : 'Set a password'}
          </h2>
        </div>
        <p className="mt-2 text-sm text-ink-muted">
          {user.has_password
            ? 'Use at least 8 characters. A longer passphrase is easier to remember and harder to guess.'
            : 'Add a password so you can sign in with email as well as Google.'}
        </p>
        <div className="mt-5">
          <PasswordForm hasPassword={user.has_password} />
        </div>
      </section>

      {/* Data */}
      <section className="card mt-5 p-5 sm:p-7" aria-labelledby="data-heading">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-brass-dark" aria-hidden />
          <h2 id="data-heading" className="font-display text-xl">
            Your data
          </h2>
        </div>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-ink-soft">
          Download a machine-readable copy of your account: profile, cases, hearing history, sealed report metadata,
          usage ledger and billing status. Evidence Envelope exports for individual reports live on each report page
          (Pro and Ultra).
        </p>
        <div className="mt-4">
          <AccountExportButton />
        </div>
      </section>

      {/* Danger zone */}
      <section className="card mt-5 border-oxblood/25 p-5 sm:p-7" aria-labelledby="danger-heading">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-4 w-4 text-oxblood" aria-hidden />
          <h2 id="danger-heading" className="font-display text-xl">
            Delete account
          </h2>
        </div>
        <div className="mt-5">
          <DeleteAccountForm hasPassword={user.has_password} planName={quota.limits.name} />
        </div>
      </section>
    </div>
  );
}
