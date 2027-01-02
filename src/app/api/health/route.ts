import { NextResponse } from 'next/server';
import { pingDb } from '@/lib/db';
import { engineDescription } from '@/lib/ai/provider';
import { billingConfigured, creditsBillingConfigured } from '@/lib/billing/paddle';
import { emailConfigured } from '@/lib/email';
import { devBillingEnabled, isDemoMode } from '@/lib/env';
import { webSearchProviderLabel, redditConfigured } from '@/lib/research/adapters';

export const dynamic = 'force-dynamic';

export async function GET() {
  const db = await pingDb();
  const engine = engineDescription();
  return NextResponse.json(
    {
      ok: db,
      service: 'auditova',
      time: new Date().toISOString(),
      db: db ? 'ok' : 'unreachable',
      engine: { id: engine.id, label: engine.label, model: engine.model ?? null },
      capabilities: {
        llm: engine.id !== 'rules',
        web_search: webSearchProviderLabel(),
        reddit: redditConfigured(),
        billing: billingConfigured(),
        credit_packs: creditsBillingConfigured(),
        dev_billing: devBillingEnabled(),
        email: emailConfigured() ? 'resend' : 'outbox',
        demo_mode: isDemoMode(),
      },
    },
    { status: db ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}
