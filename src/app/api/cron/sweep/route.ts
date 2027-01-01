import { execute } from '@/lib/db';
import { cleanupExpiredSessions } from '@/lib/auth/session';
import { ApiError, bearerToken, handleRouteError, json } from '@/lib/http';
import { sweepStaleRuns } from '@/lib/pipeline/runner';
import { safeEqual } from '@/lib/utils/crypto';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function isAuthorized(req: Request): boolean {
  const secret = (process.env.CRON_SECRET || '').trim();
  if (!secret) return false;
  const candidates = [bearerToken(req) ?? '', req.headers.get('x-cron-secret') ?? ''];
  return candidates.some((value) => value.length > 0 && safeEqual(value, secret));
}

async function handle(req: Request) {
  try {
    if (!(process.env.CRON_SECRET || '').trim()) {
      throw new ApiError(503, 'CRON_NOT_CONFIGURED', 'Set CRON_SECRET to enable the sweep endpoint.');
    }
    if (!isAuthorized(req)) throw new ApiError(401, 'UNAUTHORIZED', 'Invalid cron secret.');
    const result = await sweepStaleRuns(10);
    await cleanupExpiredSessions();
    await execute(`delete from rate_limits where window_start < now() - interval '2 days'`);
    return json({ ok: true, recovered: result.recovered.length, run_ids: result.recovered, zombies: result.zombies });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function GET(req: Request) {
  return handle(req);
}

export async function POST(req: Request) {
  return handle(req);
}
