'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, CreditCard, ExternalLink, LoaderCircle, TriangleAlert } from 'lucide-react';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client';
import type { PlanId } from '@/lib/types';

function Spinner() {
  return <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />;
}

export function CheckoutButton({
  plan,
  label,
  className = 'btn-primary',
}: {
  plan: 'pro' | 'ultra';
  label: string;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ url: string }>('/api/billing/checkout', { method: 'POST', body: { plan } });
      window.location.assign(res.url);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="w-full">
      <button type="button" onClick={go} disabled={busy} className={`btn w-full ${className}`}>
        {busy ? <Spinner /> : <CreditCard className="h-4 w-4" aria-hidden />}
        {busy ? 'Opening secure checkout…' : label}
        {!busy && <ArrowRight className="h-4 w-4" aria-hidden />}
      </button>
      {error && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-oxblood">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

export function PortalButton({ label = 'Manage subscription', className = 'btn-outline' }: { label?: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ url: string }>('/api/billing/portal', { method: 'POST' });
      window.location.assign(res.url);
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'BILLING_NOT_CONFIGURED') {
        setError('Billing is not configured on this deployment yet.');
      } else {
        setError(errorMessage(err));
      }
      setBusy(false);
    }
  }

  return (
    <div className="w-full">
      <button type="button" onClick={go} disabled={busy} className={`btn w-full ${className}`}>
        {busy ? <Spinner /> : <ExternalLink className="h-4 w-4" aria-hidden />}
        {busy ? 'Opening portal…' : label}
      </button>
      {error && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs leading-relaxed text-oxblood">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}

export function DevPlanSwitcher({ current }: { current: PlanId }) {
  const router = useRouter();
  const [busyPlan, setBusyPlan] = useState<PlanId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const options: { id: PlanId; label: string }[] = [
    { id: 'free', label: 'Free' },
    { id: 'pro', label: 'Pro' },
    { id: 'ultra', label: 'Ultra' },
  ];

  async function pick(plan: PlanId) {
    if (busyPlan) return;
    setBusyPlan(plan);
    setError(null);
    try {
      await apiFetch('/api/billing/dev-plan', { method: 'POST', body: { plan } });
      router.refresh();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyPlan(null);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const active = o.id === current;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => pick(o.id)}
              disabled={Boolean(busyPlan) || active}
              aria-pressed={active}
              className={`btn btn-sm ${active ? 'btn-dark' : 'btn-outline'}`}
            >
              {busyPlan === o.id ? <Spinner /> : null}
              {o.label}
              {active ? ' · current' : ''}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-oxblood">
          {error}
        </p>
      )}
    </div>
  );
}
