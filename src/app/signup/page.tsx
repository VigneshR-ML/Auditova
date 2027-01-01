import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Code, FileSearch, Gavel, ShieldCheck } from 'lucide-react';
import { AuthShell } from '@/components/auth/AuthShell';
import { SignupForm } from '@/components/auth/Forms';
import { getCurrentSession } from '@/lib/auth/session';
import { googleOAuthConfigured } from '@/lib/env';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Create your account' };

export default async function SignupPage() {
  const session = await getCurrentSession();
  if (session) redirect('/app');
  const google = googleOAuthConfigured();

  return (
    <AuthShell
      eyebrow="CREATE ACCOUNT"
      title="Open your research docket."
      subtitle="Start with one case. You can see the source plan and usage impact before investigation begins."
      footer={
        <>
          Already have an account? <Link href="/login">Sign in</Link>
        </>
      }
    >
      <div className="auth-stack">
        {google && (
          <>
            <a href="/api/auth/google" className="button button-secondary">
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
              Sign up with Google
            </a>
            <div className="auth-divider">
              <span>or with email</span>
            </div>
          </>
        )}
        <SignupForm />
        <ul className="auth-benefits">
          {[
            { icon: FileSearch, text: 'Live evidence from HN, GitHub, Wikipedia, arXiv and Product Hunt — plus web search when configured.' },
            { icon: Gavel, text: 'Prosecution and defense argue both sides in a structured adversarial hearing.' },
            { icon: ShieldCheck, text: 'A relevance gate drops weak sources; a citation guard verifies every quote and caps unsupported dimensions at 30/100.' },
            { icon: Code, text: 'Every verdict arrives cited, with a verifiable Evidence Envelope export on paid plans.' },
          ].map((item) => (
            <li key={item.text}>
              <item.icon size={15} aria-hidden />
              <span>{item.text}</span>
            </li>
          ))}
        </ul>
      </div>
    </AuthShell>
  );
}
