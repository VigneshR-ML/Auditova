import { NextResponse } from 'next/server';
import { exportAccountData } from '@/lib/account';
import { requireUser } from '@/lib/auth/guards';
import { handleRouteError } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';

/** Download a JSON copy of the account's cases, runs, reports metadata and usage. */
export async function GET() {
  try {
    const user = await requireUser();
    await enforceRateLimit(`account:export:${user.id}`, 3, 3600, 'You have requested several account exports in the last hour. Try again later.');
    const data = await exportAccountData(user.id);
    return new NextResponse(`${JSON.stringify(data, null, 2)}\n`, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="auditova-account-${user.id.slice(0, 8)}.json"`,
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
