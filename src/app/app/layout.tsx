import { redirect } from 'next/navigation';
import { getCurrentSession } from '@/lib/auth/session';
import { requireEmailVerification } from '@/lib/env';
import { getQuotaSnapshot } from '@/lib/usage';
import { AppShell } from '@/components/app/AppShell';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await getCurrentSession();
  if (!session) redirect('/login');
  if (requireEmailVerification() && !session.user.email_verified_at) {
    redirect('/verify?pending=1');
  }
  const quota = await getQuotaSnapshot(session.user.id);
  return (
    <AppShell
      user={{ name: session.user.name, email: session.user.email }}
      quota={{
        plan: quota.plan,
        planName: quota.limits.name,
        auditsUsed: quota.auditsUsed,
        auditsLimit: quota.auditsLimit,
        auditsRemaining: quota.auditsRemaining,
      }}
    >
      {children}
    </AppShell>
  );
}
