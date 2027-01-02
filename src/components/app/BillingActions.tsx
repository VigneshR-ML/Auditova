'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, CreditCard, ExternalLink, LoaderCircle, TriangleAlert } from 'lucide-react';
import { ApiClientError, apiFetch, errorMessage } from '@/lib/client';
import type { PlanId } from '@/lib/types';

function Spinner() {
  return <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />;
}

function ActionError({ message }: { message: string }) {
  return (
    <p className="auth-error billing-action-error" role="alert">
      <TriangleAlert size={13} aria-hidden /> {message}
    </p>
  );
}

export function CheckoutButton({
  plan,
  label,
  className = 'button',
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
    <div className="billing-action">
      <button type="button" onClick={go} disabled={busy} className={className}>
        {busy ? <Spinner /> : <CreditCard size={15} aria-hidden />}
        {busy ? 'Opening secure checkout…' : label}
        {!busy && <ArrowRight size={15} aria-hidden />}
      </button>
      {error ? <ActionError message={error} /> : null}
    </div>
  );
}

export function PortalButton({
  label = 'Manage subscription',
  className = 'button button-secondary',
}: {
  label?: string;
  className?: string;
}) {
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
    <div className="billing-action">
      <button type="button" onClick={go} disabled={busy} className={className}>
        {busy ? <Spinner /> : <ExternalLink size={15} aria-hidden />}
        {busy ? 'Opening portal…' : label}
      </button>
      {error ? <ActionError message={error} /> : null}
    </div>
  );
}

export function CreditPackButton({ credits, label }: { credits: 3 | 10; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch<{ url: string }>('/api/billing/credits', { method: 'POST', body: { credits } });
      window.location.assign(res.url);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  return (
    <div className="billing-action">
      <button type="button" onClick={go} disabled={busy} className="button button-secondary">
        {busy ? <Spinner /> : <CreditCard size={15} aria-hidden />}
        {busy ? 'Opening secure checkout…' : label}
      </button>
      {error ? <ActionError message={error} /> : null}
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
    <div className="billing-dev-switcher">
      <div className="billing-dev-options">
        {options.map((o) => {
          const active = o.id === current;
          return (
            <button
              key={o.id}
              type="button"
              onClick={() => pick(o.id)}
              disabled={Boolean(busyPlan) || active}
              aria-pressed={active}
              className={active ? 'button' : 'button button-secondary'}
            >
              {busyPlan === o.id ? <Spinner /> : null}
              {o.label}
              {active ? ' · current' : ''}
            </button>
          );
        })}
      </div>
      {error ? <ActionError message={error} /> : null}
    </div>
  );
}
