import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AuthShell, FormError } from '@/components/auth/AuthShell';
import { LoginForm } from '@/components/auth/Forms';
import { getCurrentSession } from '@/lib/auth/session';
import { demoCredentials, googleOAuthConfigured } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in' };

const OAUTH_ERRORS: Record<string, string> = {
  google_unavailable: 'Google sign-in is not configured on this deployment.',
  google_cancelled: 'Google sign-in was cancelled before it finished.',
  google_state: 'The Google sign-in request expired. Try again.',
  google_exchange: 'Google sign-in could not be completed. Try again.',
  google_unverified: 'That Google account does not have a verified email address.',
  google_conflict: 'That email is already linked to a different Google account.',
  google_failed: 'Google sign-in failed. Try again, or use email and password.',
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const session = await getCurrentSession();
  if (session) redirect('/app');
  const { error } = await searchParams;
  const demo = demoCredentials();
  const google = googleOAuthConfigured();
  const oauthError = error ? OAUTH_ERRORS[error] ?? "Sign-in couldn't be completed. Try again." : null;

  return (
    <AuthShell
      eyebrow="Welcome back"
      title="Sign in to your docket."
      subtitle="Pick up where the court left off — cases, hearings and sealed verdicts."
      footer={
        <>
          New to Auditova?{' '}
          <Link href="/signup" className="font-semibold text-oxblood hover:underline">
            File your first idea
          </Link>
        </>
      }
    >
      <div className="space-y-5">
        {oauthError && <FormError message={oauthError} />}
        {google && (
          <>
            <a href="/api/auth/google" className="btn btn-outline w-full">
              <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden>
                <path
                  fill="#4285F4"
                  d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.09 3.57-5.16 3.57-8.81Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.96-1.07 7.95-2.91l-3.88-3.01c-1.07.72-2.45 1.15-4.07 1.15-3.13 0-5.78-2.11-6.73-4.96H1.29v3.11A12 12 0 0 0 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.27 14.27a7.21 7.21 0 0 1 0-4.54V6.62H1.29a12 12 0 0 0 0 10.76l3.98-3.11Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.77c1.76 0 3.35.61 4.6 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.98 3.11C6.22 6.88 8.87 4.77 12 4.77Z"
                />
              </svg>
              Continue with Google
            </a>
            <div className="rule-ornament docket-sm">
              <span>or with email</span>
            </div>
          </>
        )}
        <LoginForm demo={demo} />
      </div>
    </AuthShell>
  );
}
