import { requireSession } from '@/lib/auth/guards';
import { requireEmailVerification } from '@/lib/env';
import { handleRouteError, json } from '@/lib/http';
import { publicQuota } from '@/lib/run-service';
import { getQuotaSnapshot } from '@/lib/usage';

export async function GET() {
  try {
    const session = await requireSession();
    const quota = await getQuotaSnapshot(session.user.id);
    return json({
      user: session.user,
      quota: publicQuota(quota),
      email_verification_required: requireEmailVerification(),
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
