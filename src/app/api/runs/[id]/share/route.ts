import { requireUser } from '@/lib/auth/guards';
import { execute } from '@/lib/db';
import { ApiError, assertSameOrigin, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { recordEvent } from '@/lib/pipeline/runner';
import { getRunForUser } from '@/lib/repo';
import { shareSchema } from '@/lib/schemas';
import { getQuotaSnapshot } from '@/lib/usage';
import { randomToken } from '@/lib/utils/crypto';

type Ctx = { params: Promise<{ id: string }> };

/** Turn the read-only public share link for a sealed report on or off. Pro/Ultra only. */
export async function POST(req: Request, ctx: Ctx) {
  try {
    assertSameOrigin(req);
    const user = await requireUser();
    const { id } = await ctx.params;
    const body = await parseJsonBody(req, shareSchema);
    const run = await getRunForUser(id, user.id);
    if (!run) throw new ApiError(404, 'NOT_FOUND', 'Hearing not found.');
    if (run.status !== 'completed') {
      throw new ApiError(409, 'RUN_NOT_COMPLETE', 'Share links are available once the verdict is sealed.');
    }

    if (body.enabled) {
      const quota = await getQuotaSnapshot(user.id);
      if (!quota.limits.shareLinks) {
        throw new ApiError(
          402,
          'UPGRADE_REQUIRED',
          'Read-only share links are available on the Pro and Ultra plans. Upgrade to share this report.',
          { plan: quota.plan, feature: 'share' },
        );
      }
      const token = run.share_token ?? randomToken(18);
      await execute(`update audit_runs set share_enabled = true, share_token = $2 where id = $1 and user_id = $3`, [
        run.id,
        token,
        user.id,
      ]);
      if (!run.share_token) await recordEvent('share_link_created', user.id, { run_id: run.id });
      return json({ share_enabled: true, share_url: `/share/${token}` });
    }

    await execute(`update audit_runs set share_enabled = false where id = $1 and user_id = $2`, [run.id, user.id]);
    return json({ share_enabled: false, share_url: null });
  } catch (err) {
    return handleRouteError(err);
  }
}
