#!/usr/bin/env node
// Offline verifier for an Auditova Evidence Envelope (auditova.evidence-envelope/v1).
//
//   node scripts/verify-envelope.mjs envelope.json
//   node scripts/verify-envelope.mjs envelope.json --secret "$ENVELOPE_SIGNING_SECRET"
//   cat envelope.json | node scripts/verify-envelope.mjs - --json
//
// Checks, without touching the network or database:
//   1. Schema + structural sanity.
//   2. Every citation points at a document in source_manifest; every evidence
//      item points at a manifest entry.
//   3. The SHA-256 integrity hash recomputed over the canonical JSON of
//      {schema, source_manifest, evidence, claims, assessment} matches metadata.
//   4. If metadata.signature is present and a secret is supplied, the
//      HMAC-SHA256 of the integrity hash matches.
//
// Exit codes: 0 = verified, 1 = verification failed or file unreadable, 2 = usage.
import fs from 'node:fs';
import path from 'node:path';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './load-env.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
loadEnv(root);

const SCHEMA = 'auditova.evidence-envelope/v1';

/** Must match canonicalJson() in src/lib/utils/crypto.ts exactly. */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

function sha256Hex(input) {
  return createHash('sha256').update(input).digest('hex');
}

function parseArgs(argv) {
  const out = { file: null, secret: process.env.ENVELOPE_SIGNING_SECRET || '', json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--secret') out.secret = argv[++i] || '';
    else if (a.startsWith('--secret=')) out.secret = a.slice('--secret='.length);
    else if (a === '--help' || a === '-h') out.help = true;
    else if (!out.file) out.file = a;
    else {
      console.error(`Unknown argument: ${a}`);
      process.exit(2);
    }
  }
  return out;
}

function readInput(file) {
  if (!file || file === '-') return fs.readFileSync(0, 'utf8');
  return fs.readFileSync(file, 'utf8');
}

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  let ab;
  let bb;
  try {
    ab = Buffer.from(a, 'hex');
    bb = Buffer.from(b, 'hex');
  } catch {
    return false;
  }
  if (ab.length === 0 || ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

function verify(envelope, secret) {
  const checks = [];
  const errors = [];
  const add = (name, ok, detail = '') => {
    checks.push({ name, ok, detail });
    if (!ok && detail) errors.push(`${name}: ${detail}`);
  };

  // 1. Shape
  const isObj = envelope && typeof envelope === 'object' && !Array.isArray(envelope);
  add('schema', isObj && envelope.schema === SCHEMA, isObj ? `found "${envelope.schema}"` : 'not a JSON object');
  if (!isObj || envelope.schema !== SCHEMA) return { ok: false, checks, errors, signature_state: 'not_checked' };

  const hasArrays =
    Array.isArray(envelope.source_manifest) &&
    Array.isArray(envelope.evidence) &&
    Array.isArray(envelope.claims) &&
    envelope.assessment &&
    typeof envelope.assessment === 'object';
  add('structure', hasArrays, 'source_manifest, evidence, claims and assessment are required');
  if (!hasArrays) return { ok: false, checks, errors, signature_state: 'not_checked' };

  // 2. Referential integrity
  const manifestCodes = new Set(envelope.source_manifest.map((s) => s && s.evidence_code));
  const missingSources = new Set();
  for (const claim of envelope.claims) {
    for (const cit of claim.citations || []) {
      if (!manifestCodes.has(cit.evidence_code)) missingSources.add(`${claim.claim_id}→${cit.evidence_code}`);
    }
  }
  add(
    'claim-sources-in-manifest',
    missingSources.size === 0,
    missingSources.size ? `citations reference unknown sources: ${[...missingSources].slice(0, 5).join(', ')}` : `${envelope.claims.length} claims checked`,
  );

  const badEvidence = [];
  for (const ev of envelope.evidence) {
    if (!manifestCodes.has(ev.file_id)) badEvidence.push(`${ev.evidence_id}→${ev.file_id}`);
  }
  add(
    'evidence-in-manifest',
    badEvidence.length === 0,
    badEvidence.length ? `evidence items reference unknown files: ${badEvidence.slice(0, 5).join(', ')}` : `${envelope.evidence.length} items checked`,
  );

  const hashFormatOk = envelope.source_manifest.every((s) => typeof s.file_hash === 'string' && /^[0-9a-f]{64}$/.test(s.file_hash));
  add('file-hashes-are-sha256', hashFormatOk, hashFormatOk ? `${envelope.source_manifest.length} files` : 'every source needs a 64-char hex SHA-256 file_hash');

  // 3. Integrity hash
  const payload = {
    schema: envelope.schema,
    source_manifest: envelope.source_manifest,
    evidence: envelope.evidence,
    claims: envelope.claims,
    assessment: envelope.assessment,
  };
  const expected = sha256Hex(canonicalJson(payload));
  const actual = envelope.metadata && typeof envelope.metadata.integrity_hash === 'string' ? envelope.metadata.integrity_hash : '';
  const integrityOk = expected === actual;
  add(
    'integrity-hash',
    integrityOk,
    integrityOk
      ? `sha256:${expected.slice(0, 16)}… matches metadata.integrity_hash`
      : `computed ${expected.slice(0, 16)}… but envelope seals ${actual ? `${actual.slice(0, 16)}…` : '(missing)'} — the file was modified after export`,
  );

  // 4. Optional signature
  const signature = envelope.metadata && envelope.metadata.signature;
  let signatureState = 'absent';
  if (signature) {
    if (!secret) {
      signatureState = 'unverified';
      checks.push({
        name: 'hmac-signature',
        ok: true,
        detail: 'envelope carries an HMAC signature, but no secret was supplied (--secret or ENVELOPE_SIGNING_SECRET) — not checked',
      });
    } else {
      const expectedSig = createHmac('sha256', secret).update(actual).digest('hex');
      const sigOk = signature.alg === 'HMAC-SHA256' && safeEqualHex(expectedSig, signature.value);
      signatureState = sigOk ? 'valid' : 'invalid';
      add(
        'hmac-signature',
        sigOk,
        sigOk ? 'HMAC-SHA256 over the integrity hash matches' : 'signature mismatch — wrong secret or tampered envelope',
      );
    }
  } else {
    checks.push({ name: 'hmac-signature', ok: true, detail: 'no signature on envelope (optional — set ENVELOPE_SIGNING_SECRET before export to sign)' });
  }

  const ok = checks.every((c) => c.ok) && signatureState !== 'invalid' && signatureState !== 'unverified';
  return { ok, checks, errors, signature_state: signatureState };
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('Usage: node scripts/verify-envelope.mjs <envelope.json | -> [--secret <secret>] [--json]');
    process.exit(0);
  }
  if (!args.file) {
    console.error('Usage: node scripts/verify-envelope.mjs <envelope.json | -> [--secret <secret>] [--json]');
    process.exit(2);
  }

  let raw;
  try {
    raw = readInput(args.file);
  } catch (err) {
    console.error(`✗ Could not read ${args.file}: ${err.message}`);
    process.exit(1);
  }

  let envelope;
  try {
    envelope = JSON.parse(raw);
  } catch (err) {
    console.error(`✗ Not valid JSON: ${err.message}`);
    process.exit(1);
  }

  const result = verify(envelope, args.secret);

  if (args.json) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const meta = envelope && envelope.metadata ? envelope.metadata : {};
    console.log('');
    console.log('Auditova Evidence Envelope verification');
    console.log('──────────────────────────────────────────────────────────────');
    console.log(`Envelope   : ${meta.id ?? '(no id)'}`);
    console.log(`Case       : ${meta.case_title ?? '(untitled)'}`);
    console.log(`Created    : ${meta.created_at ?? '(unknown)'}`);
    console.log(`Generator  : ${meta.generator ?? '(unknown)'}`);
    console.log(`Claims     : ${Array.isArray(envelope?.claims) ? envelope.claims.length : 0}  ·  Evidence items: ${Array.isArray(envelope?.evidence) ? envelope.evidence.length : 0}  ·  Sources: ${Array.isArray(envelope?.source_manifest) ? envelope.source_manifest.length : 0}`);
    console.log('──────────────────────────────────────────────────────────────');
    for (const c of result.checks) {
      console.log(`  ${c.ok ? '✓' : '✗'} ${c.name.padEnd(26)} ${c.detail}`);
    }
    console.log('──────────────────────────────────────────────────────────────');
    if (result.ok) {
      console.log('VERIFIED — the envelope is internally consistent and has not been altered since it was sealed.');
    } else {
      console.log('FAILED — do not trust this envelope.');
      for (const e of result.errors) console.log(`  · ${e}`);
    }
    console.log('');
  }

  process.exit(result.ok ? 0 : 1);
}

main();
