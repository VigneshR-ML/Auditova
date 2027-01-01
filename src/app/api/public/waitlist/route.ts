import { execute, queryOne } from '@/lib/db';
import { assertSameOrigin, clientIp, handleRouteError, json, parseJsonBody } from '@/lib/http';
import { enforceRateLimit } from '@/lib/ratelimit';
import { waitlistSchema } from '@/lib/schemas';

export const dynamic = 'force-dynamic';

/**
 * Public waitlist intake used by the embedded landing page. Idempotent per
 * `Idempotency-Key` header and per lower-cased email address: re-submitting
 * never creates a second row and never leaks whether an address was listed.
 */
export async function POST(req: Request) {
  try {
    assertSameOrigin(req);
    const ip = clientIp(req);
    await enforceRateLimit(`waitlist:ip:${ip}`, 10, 3600, 'Too many waitlist requests from this address. Try again later.');
    const body = await parseJsonBody(req, waitlistSchema);
    const key = (req.headers.get('idempotency-key') || '').trim().slice(0, 120) || null;

    if (key) {
      const existing = await queryOne<{ id: string }>(`select id from waitlist_requests where idempotency_key = $1`, [key]);
      if (existing) return json({ ok: true, status: 'joined' }, 201);
    }

    const inserted = await queryOne<{ id: string }>(
      `insert into waitlist_requests (email, use_case, consent, source, idempotency_key)
       values ($1, $2, $3, $4, $5)
       on conflict do nothing
       returning id`,
      [body.email, body.useCase, body.consent, body.source || 'landing', key],
    );
    if (!inserted) {
      // Either the email is already on the list, or the key raced another insert.
      // Make repeat submissions with the same key idempotent too.
      if (key) {
        try {
          await execute(`update waitlist_requests set idempotency_key = coalesce(idempotency_key, $1) where lower(email) = $2`, [key, body.email]);
        } catch {
          // Another row owns this key; the request is still a successful no-op.
        }
      }
      return json({ ok: true, status: 'already_joined' }, 200);
    }
    return json({ ok: true, status: 'joined' }, 201);
  } catch (err) {
    return handleRouteError(err);
  }
}
