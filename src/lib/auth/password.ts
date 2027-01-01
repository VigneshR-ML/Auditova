// Password hashing with scrypt (Node built-in). Format:
//   scrypt$N$r$p$salt$hash   (salt & hash base64url)
// Parameters are stored with each hash so they can be raised later without
// invalidating existing credentials.

import { randomBytes, scrypt as scryptCb, scryptSync, timingSafeEqual } from 'node:crypto';

const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;
const MAXMEM = 64 * 1024 * 1024;

function scryptAsync(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM }, (err, key) => {
      if (err) reject(err);
      else resolve(key);
    });
  });
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('base64url');
  const key = await scryptAsync(password.normalize('NFKC'), salt);
  return `scrypt$${N}$${R}$${P}$${salt}$${key.toString('base64url')}`;
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored) return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, nRaw, rRaw, pRaw, salt, hash] = parts;
  const n = Number(nRaw);
  const r = Number(rRaw);
  const p = Number(pRaw);
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p) || !salt || !hash) return false;
  if (n < 1024 || n > 1 << 20 || r < 1 || r > 32 || p < 1 || p > 16) return false;
  try {
    const key = await new Promise<Buffer>((resolve, reject) => {
      scryptCb(password.normalize('NFKC'), salt, KEYLEN, { N: n, r, p, maxmem: 256 * 1024 * 1024 }, (err, derived) => {
        if (err) reject(err);
        else resolve(derived);
      });
    });
    const expected = Buffer.from(hash, 'base64url');
    if (expected.length !== key.length) return false;
    return timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

let dummyHash: string | null = null;

/**
 * A real scrypt hash of an unguessable value, used to equalise timing when an
 * email address is unknown. Computed lazily once per process.
 */
export function dummyPasswordHash(): string {
  if (!dummyHash) {
    const salt = 'auditova-dummy-salt';
    const key = scryptSync(randomBytes(24).toString('hex'), salt, KEYLEN, { N, r: R, p: P, maxmem: MAXMEM });
    dummyHash = `scrypt$${N}$${R}$${P}$${salt}$${key.toString('base64url')}`;
  }
  return dummyHash;
}

export interface PasswordCheck {
  ok: boolean;
  message?: string;
}

/** Password policy: 8–200 characters, not trivially guessable. */
export function checkPasswordStrength(password: string, email?: string): PasswordCheck {
  if (typeof password !== 'string' || password.length < 8) {
    return { ok: false, message: 'Password must be at least 8 characters.' };
  }
  if (password.length > 200) return { ok: false, message: 'Password must be at most 200 characters.' };
  const lower = password.toLowerCase();
  const local = (email ?? '').toLowerCase().split('@')[0] ?? '';
  if (local.length >= 3 && lower.includes(local)) {
    return { ok: false, message: 'Password must not contain your email address.' };
  }
  const trivial = new Set([
    'password', 'password1', 'password123', '12345678', '123456789', '1234567890', 'qwertyui', 'qwerty123',
    'letmein1', 'iloveyou', 'admin123', 'welcome1', 'auditova',
  ]);
  if (trivial.has(lower)) return { ok: false, message: 'Choose a less common password.' };
  return { ok: true };
}
