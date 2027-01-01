import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getCurrentSession } from '@/lib/auth/session';
import { requireEmailVerification } from '@/lib/env';
import { getQuotaSnapshot } from '@/lib/usage';
import { fmtDate, Mark } from '@/components/report/Section';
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
    <div className="app-page settings-page">
      <div className="app-page-header">
        <div>
          <span className="figure-label">SETTINGS / ACCOUNT & SECURITY</span>
          <h1>Account & security.</h1>
          <p>Your profile, sign-in methods, and the data you control.</p>
        </div>
        <div className="page-header-actions">
          <Link href="/app/billing" className="button button-secondary">
            Plan & billing
          </Link>
        </div>
      </div>

      {needsVerification && (
        <div className="settings-verify-wrap">
          <ResendVerification email={user.email} />
        </div>
      )}

      <div className="settings-layout">
        <div className="settings-main">
          {/* ── Profile ─────────────────────────────────────────────────── */}
          <section className="settings-section" aria-labelledby="profile-heading">
            <header>
              <span>PROFILE</span>
              <h2 id="profile-heading">Who the court knows you as.</h2>
              <p>Identity on record for this account.</p>
            </header>
            <div className="brief-grid-document">
              <div>
                <span>NAME</span>
                <p>{user.name || '—'}</p>
              </div>
              <div>
                <span>EMAIL</span>
                <p>
                  {user.email}{' '}
                  {user.email_verified_at ? (
                    <Mark tone="support">Verified</Mark>
                  ) : (
                    <Mark tone="warning">Unverified</Mark>
                  )}
                </p>
              </div>
              <div>
                <span>SIGN-IN METHODS</span>
                <p>
                  {user.has_password ? 'Email & password' : ''}
                  {user.has_password && user.google_linked ? ' · ' : ''}
                  {user.google_linked ? 'Google' : ''}
                  {!user.has_password && !user.google_linked ? '—' : ''}
                </p>
              </div>
              <div>
                <span>MEMBER SINCE</span>
                <p>{fmtDate(user.created_at)}</p>
              </div>
              <div>
                <span>PLAN</span>
                <p>
                  {quota.limits.name} · {quota.auditsUsed}/{quota.auditsLimit} audits used this period
                </p>
              </div>
              <div>
                <span>ACTIVE CASES</span>
                <p>
                  {quota.activeCases} of {quota.maxActiveCases}
                </p>
              </div>
            </div>
          </section>

          {/* ── Password ────────────────────────────────────────────────── */}
          <section className="settings-section" aria-labelledby="password-heading">
            <header>
              <span>SECURITY</span>
              <h2 id="password-heading">{user.has_password ? 'Change password' : 'Set a password'}</h2>
              <p>
                {user.has_password
                  ? 'Use at least 8 characters. A longer passphrase is easier to remember and harder to guess.'
                  : 'Add a password so you can sign in with email as well as Google.'}
              </p>
            </header>
            <PasswordForm hasPassword={user.has_password} />
          </section>

          {/* ── Data ─────────────────────────────────────────────────────── */}
          <section className="settings-section" aria-labelledby="data-heading">
            <header>
              <span>YOUR DATA</span>
              <h2 id="data-heading">Take a copy of the record.</h2>
              <p>
                Download a machine-readable copy of your account: profile, cases, hearing history, sealed report
                metadata, usage ledger and billing status. Evidence Envelope exports for individual reports live on
                each report page (Pro and Ultra).
              </p>
            </header>
            <AccountExportButton />
          </section>

          {/* ── Danger zone ──────────────────────────────────────────────── */}
          <section className="settings-section settings-danger" aria-labelledby="danger-heading">
            <header>
              <span>DANGER ZONE</span>
              <h2 id="danger-heading">Delete account</h2>
              <p>Permanent and immediate. Nothing is recoverable after this.</p>
            </header>
            <DeleteAccountForm hasPassword={user.has_password} planName={quota.limits.name} />
          </section>
        </div>

        {/* ── Aside ──────────────────────────────────────────────────────── */}
        <aside className="settings-aside">
          <span>AT A GLANCE</span>
          <div>
            <b>PLAN</b>
            <small>{quota.limits.name}</small>
          </div>
          <div>
            <b>AUDITS</b>
            <small>
              {quota.auditsUsed} USED · {quota.auditsRemaining} LEFT
            </small>
          </div>
          <div>
            <b>MEMBER SINCE</b>
            <small>{fmtDate(user.created_at).toUpperCase()}</small>
          </div>
          <Link href="/app/billing" className="button button-secondary">
            Manage plan
          </Link>
          <small>
            Changing your password signs out other sessions. Deleting your account removes every case and sealed
            report immediately.
          </small>
        </aside>
      </div>
    </div>
  );
}
