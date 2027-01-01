import Link from 'next/link';
import { AuthShell } from '@/components/auth/AuthShell';
import { ForgotForm } from '@/components/auth/Forms';

export const metadata = { title: 'Reset your password' };

export default function ForgotPage() {
  return (
    <AuthShell
      eyebrow="Password help"
      title="Forgot your password?"
      subtitle="Enter the email on your account and we’ll send a single-use link to choose a new one."
      footer={
        <>
          Remembered it?{' '}
          <Link href="/login" className="font-semibold text-oxblood hover:underline">
            Back to sign in
          </Link>
        </>
      }
    >
      <ForgotForm />
    </AuthShell>
  );
}
