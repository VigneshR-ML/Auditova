import { getPaddleConfig, verifyPaddleSignature } from '@/lib/billing/paddle';
import { recordAndProcessPaddleEvent, type PaddleEventPayload } from '@/lib/billing/sync';
import { json } from '@/lib/http';

export const dynamic = 'force-dynamic';

/**
 * Paddle Billing webhook endpoint. Verifies the `Paddle-Signature` HMAC over
 * the raw body, then applies subscription events idempotently. Never requires
 * a session cookie and never enforces same-origin (Paddle calls it server-to-server).
 */
export async function POST(req: Request) {
  const cfg = getPaddleConfig();
  if (!cfg || !cfg.webhookSecret) {
    return json({ error: { code: 'WEBHOOK_NOT_CONFIGURED', message: 'Paddle webhook secret is not configured.' } }, 503);
  }
  const rawBody = await req.text();
  const signature = req.headers.get('paddle-signature');
  if (!verifyPaddleSignature(rawBody, signature, cfg.webhookSecret)) {
    return json({ error: { code: 'INVALID_SIGNATURE', message: 'Webhook signature verification failed.' } }, 401);
  }
  let event: PaddleEventPayload;
  try {
    event = JSON.parse(rawBody) as PaddleEventPayload;
  } catch {
    return json({ error: { code: 'INVALID_JSON', message: 'Webhook body is not valid JSON.' } }, 400);
  }
  if (!event || typeof event !== 'object' || (!event.event_id && !event.notification_id)) {
    return json({ error: { code: 'INVALID_EVENT', message: 'Webhook is missing an event id.' } }, 400);
  }
  try {
    const outcome = await recordAndProcessPaddleEvent(event);
    return json({ received: true, ...outcome });
  } catch (err) {
    console.error('[billing] webhook processing failed:', err instanceof Error ? err.message : err);
    // 500 so Paddle retries; event row stays unprocessed for a safe retry.
    return json({ error: { code: 'WEBHOOK_FAILED', message: 'Could not process the webhook.' } }, 500);
  }
}
