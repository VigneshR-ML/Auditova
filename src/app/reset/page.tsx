import { AuthShell } from '@/components/auth/AuthShell';
import { ResetForm } from '@/components/auth/Forms';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Choose a new password' };

export default async function ResetPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  return (
    <AuthShell
      eyebrow="Password reset"
      title="Choose a new password."
      subtitle="The link you followed works once and expires 60 minutes after it was sent."
    >
      <ResetForm token={typeof token === 'string' ? token : ''} />
    </AuthShell>
  );
}
