// Central, lazily-evaluated environment helpers. Reading process.env at call
// time (not module load) keeps tests and scripts able to vary configuration.

export function appUrl(): string {
  return (process.env.APP_URL || 'http://localhost:3000').replace(/\/+$/, '');
}

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production';
}

export function isDemoMode(): boolean {
  return process.env.DEMO_MODE === 'true';
}

export function demoCredentials(): { email: string; password: string } | null {
  if (!isDemoMode()) return null;
  return {
    email: (process.env.DEMO_EMAIL || 'demo@auditova.app').trim().toLowerCase(),
    password: process.env.DEMO_PASSWORD || 'demo-auditova-2026',
  };
}

export function requireEmailVerification(): boolean {
  const raw = process.env.REQUIRE_EMAIL_VERIFICATION;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  return isProduction() && Boolean(process.env.RESEND_API_KEY);
}

export function googleOAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function devBillingEnabled(): boolean {
  return process.env.ALLOW_DEV_BILLING === 'true' && !isProduction();
}

export function numEnv(name: string, fallback: number): number {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function intEnv(name: string, fallback: number, min = 1, max = 120_000): number {
  const n = Math.trunc(Number(process.env[name]));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function boolEnv(name: string, fallback = false): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return raw === 'true' || raw === '1';
}
