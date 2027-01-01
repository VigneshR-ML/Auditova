import { AuthShell } from '@/components/auth/AuthShell';
import { VerifyClient } from '@/components/auth/Forms';
import { getCurrentUser } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Verify your email' };

export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string; pending?: string }>;
}) {
  const { token, pending } = await searchParams;
  const user = await getCurrentUser();
  const verifying = typeof token === 'string' && token.length > 0;
  const isPending = !verifying && pending === '1';

  return (
    <AuthShell
      eyebrow="EMAIL VERIFICATION"
      title={verifying ? 'Verifying your email.' : isPending ? 'Confirm your email address.' : 'Verify your email.'}
      subtitle={
        verifying
          ? 'One moment while we check your link.'
          : isPending
            ? 'Verification keeps your docket tied to a real inbox and protects your hearings.'
            : undefined
      }
    >
      <VerifyClient token={verifying ? token : undefined} pending={isPending} email={user?.email ?? null} />
    </AuthShell>
  );
}
