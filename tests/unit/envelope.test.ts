import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  ENVELOPE_SCHEMA,
  ENVELOPE_GENERATOR,
  buildEnvelope,
  verifyEnvelope,
  computeIntegrityHash,
  signIntegrityHash,
  extractReportClaims,
  envelopeToCsv,
  shortHash,
  type EvidenceEnvelope,
} from '@/lib/courtroom/envelope';
import { EVIDENCE_ROWS, makeReport, cloneEnvelope, EXHIBITS } from './fixtures';

const RUN_ID = '11111111-2222-3333-4444-555555555555';
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auditova-envelope-'));
afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function freshEnvelope(secret?: string): EvidenceEnvelope {
  return buildEnvelope({
    report: makeReport(),
    evidence: EVIDENCE_ROWS,
    runId: RUN_ID,
    createdAt: '2026-01-01T12:05:00.000Z',
    ...(secret ? { signingSecret: secret } : {}),
  });
}

/** Recursively rebuild every object with its keys in reverse order. */
function reverseKeys<T>(value: T): T {
  if (Array.isArray(value)) return value.map((v) => reverseKeys(v)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).reverse()) {
      out[key] = reverseKeys((value as Record<string, unknown>)[key]);
    }
    return out as T;
  }
  return value;
}

describe('buildEnvelope', () => {
  it('builds an unsigned v1 envelope with stable metadata', () => {
    const env = freshEnvelope();
    expect(env.schema).toBe(ENVELOPE_SCHEMA);
    expect(env.schema).toBe('auditova.evidence-envelope/v1');
    expect(env.oes_version).toBe('1.0');
    expect(env.metadata.id).toBe(RUN_ID);
    expect(env.metadata.created_at).toBe('2026-01-01T12:05:00.000Z');
    expect(env.metadata.generator).toBe(ENVELOPE_GENERATOR);
    expect(env.metadata.case_title).toBe('LedgerLens');
    expect(env.metadata.engine).toBe('Rules engine · deterministic, keyless');
    expect(env.metadata.integrity_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(env.metadata.signature).toBeUndefined();
  });

  it('maps every evidence row onto a source manifest entry with its content hash', () => {
    const env = freshEnvelope();
    expect(env.source_manifest).toHaveLength(EVIDENCE_ROWS.length);
    const first = env.source_manifest[0]!;
    expect(first).toMatchObject({
      file_id: 'EV-01',
      evidence_code: 'EV-01',
      file_name: EVIDENCE_ROWS[0]!.title,
      url: EVIDENCE_ROWS[0]!.url,
      source: 'hn',
      source_label: 'Hacker News',
      author: 'founder_x',
      published_at: '2025-11-02T10:00:00.000Z',
      file_hash: EVIDENCE_ROWS[0]!.content_hash,
    });
    // Absent optional fields are normalised to null.
    expect(env.source_manifest[1]!.author).toBeNull();
    expect(env.source_manifest[1]!.published_at).toBeNull();
  });

  it('extracts claims from every report surface in a deterministic order', () => {
    const report = makeReport();
    const pairs = extractReportClaims(report);
    // 14 dimensions + 2 exhibits + 4 debate points (opening 2, round 1 × 2) + 1 ruling reason
    expect(pairs).toHaveLength(21);
    expect(pairs.slice(0, 14).every((p) => p.where.startsWith('dimension:'))).toBe(true);
    expect(pairs.slice(14, 16).map((p) => p.where)).toEqual(['exhibit:EX-01', 'exhibit:EX-02']);
    expect(pairs.slice(16, 20).map((p) => p.where)).toEqual([
      'debate.opening.prosecution',
      'debate.opening.defense',
      'debate.round1.prosecution',
      'debate.round1.defense',
    ]);
    expect(pairs[20]!.where).toBe('ruling');

    const env = freshEnvelope();
    expect(env.claims).toHaveLength(21);
    expect(env.claims.map((c) => c.claim_id)).toEqual(
      Array.from({ length: 21 }, (_, i) => `CLM-${String(i + 1).padStart(3, '0')}`),
    );
    expect(env.claims[0]!.where).toBe('dimension:pain_intensity');
    expect(env.claims[0]!.text).toBe('Pain intensity: Pain intensity rationale grounded in the evidence.');
    const market = env.claims.find((c) => c.where === 'dimension:market_size')!;
    expect(market.grounded).toBe(false);
    expect(market.citations).toEqual([]);
    expect(env.claims.filter((c) => c.grounded)).toHaveLength(20);
  });

  it('creates one evidence item per claim citation, binding claim → quote → manifest file', () => {
    const env = freshEnvelope();
    // 13 grounded dimensions + 2 exhibits + 4 debate points + 1 ruling reason = 20 citations
    expect(env.evidence).toHaveLength(20);
    expect(env.evidence.map((e) => e.evidence_id).slice(0, 3)).toEqual(['EV-0001', 'EV-0002', 'EV-0003']);
    const first = env.evidence[0]!;
    expect(first.file_id).toBe('EV-01');
    expect(first.location.source_url).toBe(EVIDENCE_ROWS[0]!.url);
    expect(first.location.match_status).toBe('verified');
    expect(first.location.similarity).toBe(1);
    expect(first.location.matched_text).toBe('Practice managers say the month-end close is the worst part of the job');
    expect(first.analysis.where).toBe('dimension:pain_intensity');
    expect(first.analysis.claim).toContain('Pain intensity rationale');
    expect(first.analysis.grounded).toBe(true);
    expect(first.content.snippet.length).toBeGreaterThan(0);
    // Every evidence item points at a manifest entry.
    const codes = new Set(env.source_manifest.map((s) => s.evidence_code));
    expect(env.evidence.every((e) => codes.has(e.file_id))).toBe(true);
  });

  it('skips citations whose document is not in the evidence list', () => {
    const report = makeReport({
      exhibits: [
        {
          ...EXHIBITS[0]!,
          citations: [
            ...EXHIBITS[0]!.citations,
            { code: 'EV-99', quote: 'orphan', status: 'verified', similarity: 1, url: 'https://example.com/ghost' },
          ],
        },
      ],
    });
    const env = buildEnvelope({ report, evidence: EVIDENCE_ROWS, runId: RUN_ID });
    expect(env.evidence.some((e) => e.file_id === 'EV-99')).toBe(false);
    // The claim still records the citation, so the manifest mismatch is visible.
    const exhibitClaim = env.claims.find((c) => c.where === 'exhibit:EX-01')!;
    expect(exhibitClaim.citations.map((c) => c.evidence_code)).toEqual(['EV-01', 'EV-99']);
  });

  it('records the assessment dimensions, caps and citation metrics', () => {
    const env = freshEnvelope();
    expect(env.assessment).toMatchObject({
      verdict: 'PIVOT',
      score: 61.2,
      raw_score: 63.6,
      confidence: 'medium',
      grounding_rate: 0.9,
      citation_accuracy: 0.933,
    });
    expect(env.assessment.dimensions).toHaveLength(14);
    const market = env.assessment.dimensions.find((d) => d.key === 'market_size')!;
    expect(market).toMatchObject({ raw_score: 71, score: 30, cap_applied: true, grounded: false, evidence_codes: [] });
    expect(market.weight).toBe(8);
    const pain = env.assessment.dimensions.find((d) => d.key === 'pain_intensity')!;
    expect(pain).toMatchObject({ cap_applied: false, grounded: true, evidence_codes: ['EV-01'] });
  });

  it('signs the integrity hash when a signing secret is supplied', () => {
    const env = freshEnvelope('top-secret');
    expect(env.metadata.signature).toEqual({
      alg: 'HMAC-SHA256',
      value: signIntegrityHash(env.metadata.integrity_hash, 'top-secret'),
    });
    expect(env.metadata.signature!.value).toMatch(/^[0-9a-f]{64}$/);
    // The signature is not part of the hashed payload, so unsigned and signed envelopes share an integrity hash.
    expect(env.metadata.integrity_hash).toBe(freshEnvelope().metadata.integrity_hash);
  });
});

describe('verifyEnvelope', () => {
  it('accepts an untampered unsigned envelope without needing a secret', () => {
    const result = verifyEnvelope(freshEnvelope());
    expect(result).toEqual({ ok: true, integrity_ok: true, signature_ok: null, errors: [] });
  });

  it('is independent of object key order (canonical JSON)', () => {
    const env = freshEnvelope();
    const reordered = reverseKeys(cloneEnvelope(env));
    expect(computeIntegrityHash(reordered)).toBe(env.metadata.integrity_hash);
    expect(verifyEnvelope(reordered).ok).toBe(true);
  });

  it.each([
    ['claim text', (e: EvidenceEnvelope) => { e.claims[0]!.text = 'A softer, edited claim.'; }],
    ['claim grounding flag', (e: EvidenceEnvelope) => { e.claims[0]!.grounded = false; }],
    ['citation quote', (e: EvidenceEnvelope) => { e.claims[0]!.citations[0]!.quote = 'A quote that was never said'; }],
    ['evidence item', (e: EvidenceEnvelope) => { e.evidence[0]!.location.quote = 'Rewritten evidence'; }],
    ['source manifest hash', (e: EvidenceEnvelope) => { e.source_manifest[0]!.file_hash = '0'.repeat(64); }],
    ['source URL', (e: EvidenceEnvelope) => { e.source_manifest[0]!.url = 'https://evil.example/swap'; }],
    ['assessment score', (e: EvidenceEnvelope) => { e.assessment.score = 99; }],
    ['assessment verdict', (e: EvidenceEnvelope) => { e.assessment.verdict = 'BUILD'; }],
    ['dropped claim', (e: EvidenceEnvelope) => { e.claims.pop(); }],
    ['added source', (e: EvidenceEnvelope) => { e.source_manifest.push({ ...e.source_manifest[0]!, file_id: 'EV-99', evidence_code: 'EV-99' }); }],
  ])('detects tampering with the %s', (_label, tamper) => {
    const env = cloneEnvelope(freshEnvelope());
    tamper(env);
    const result = verifyEnvelope(env);
    expect(result.ok).toBe(false);
    expect(result.integrity_ok).toBe(false);
    expect(result.errors.some((e) => e.includes('Integrity hash mismatch'))).toBe(true);
  });

  it('rejects a tampered integrity hash itself', () => {
    const env = cloneEnvelope(freshEnvelope());
    env.metadata.integrity_hash = 'f'.repeat(64);
    const result = verifyEnvelope(env);
    expect(result.ok).toBe(false);
    expect(result.integrity_ok).toBe(false);
  });

  it('rejects an unknown schema before hashing', () => {
    const env = cloneEnvelope(freshEnvelope()) as unknown as { schema: string };
    env.schema = 'auditova.evidence-envelope/v99';
    const result = verifyEnvelope(env as unknown as EvidenceEnvelope);
    expect(result.ok).toBe(false);
    expect(result.integrity_ok).toBe(false);
    expect(result.errors).toContain('Unknown envelope schema');
  });

  it('verifies a signed envelope with the right secret', () => {
    const env = freshEnvelope('top-secret');
    const good = verifyEnvelope(env, 'top-secret');
    expect(good).toEqual({ ok: true, integrity_ok: true, signature_ok: true, errors: [] });
  });

  it('rejects a signed envelope when the secret is wrong', () => {
    const env = freshEnvelope('top-secret');
    const bad = verifyEnvelope(env, 'wrong-secret');
    expect(bad.ok).toBe(false);
    expect(bad.integrity_ok).toBe(true);
    expect(bad.signature_ok).toBe(false);
    expect(bad.errors.some((e) => e.includes('Signature mismatch'))).toBe(true);
  });

  it('rejects a signed envelope when no secret is supplied', () => {
    const env = freshEnvelope('top-secret');
    const result = verifyEnvelope(env);
    expect(result.ok).toBe(false);
    expect(result.integrity_ok).toBe(true);
    expect(result.signature_ok).toBeNull();
    expect(result.errors.some((e) => e.includes('no verification secret'))).toBe(true);
  });

  it('detects a tampered envelope even when the attacker re-seals the integrity hash without the key', () => {
    const env = cloneEnvelope(freshEnvelope('top-secret'));
    env.assessment.score = 99;
    env.metadata.integrity_hash = computeIntegrityHash(env); // attacker recomputes the plain hash
    const result = verifyEnvelope(env, 'top-secret');
    expect(result.integrity_ok).toBe(true);
    expect(result.signature_ok).toBe(false);
    expect(result.ok).toBe(false);
  });

  it('detects content tampering on a signed envelope when the hash is left untouched', () => {
    const env = cloneEnvelope(freshEnvelope('top-secret'));
    env.claims[0]!.text = 'Changed';
    const result = verifyEnvelope(env, 'top-secret');
    expect(result.integrity_ok).toBe(false);
    expect(result.signature_ok).toBe(true); // signature still matches the original, unmodified hash
    expect(result.ok).toBe(false);
  });
});

describe('envelopeToCsv', () => {
  it('emits a BOM, CRLF rows, one claim row per citation, and one row per source', () => {
    const env = freshEnvelope();
    const csv = envelopeToCsv(env);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv.endsWith('\r\n')).toBe(true);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    // header + 20 cited claim rows + 1 uncited claim row + 2 source rows
    expect(lines).toHaveLength(1 + 20 + 1 + 2);
    expect(lines[0]).toBe(
      'record_type,id,where,claim_or_title,grounded,evidence_code,quote,citation_status,similarity,source_url,source,file_hash',
    );

    const painRow = lines.find((l) => l.startsWith('claim,CLM-001,dimension:pain_intensity,'))!;
    expect(painRow).toContain(',EV-01,');
    expect(painRow).toContain('verified,1,https://news.ycombinator.com/item?id=1,Hacker News,');
    expect(painRow).toContain(EVIDENCE_ROWS[0]!.content_hash);

    // The uncited market_size dimension still appears as a single row with blank evidence fields.
    const marketRow = lines.find((l) => l.includes('dimension:market_size'))!;
    expect(marketRow.split(',')).toHaveLength(12);
    expect(marketRow.endsWith(',false,,,,,,,')).toBe(true);

    const sourceLines = lines.filter((l) => l.startsWith('source,'));
    expect(sourceLines).toHaveLength(2);
    expect(sourceLines[0]).toBe(
      `source,EV-01,,${EVIDENCE_ROWS[0]!.title},,EV-01,,,,https://news.ycombinator.com/item?id=1,Hacker News,${EVIDENCE_ROWS[0]!.content_hash}`,
    );
  });

  it('repeats a claim row for each citation and neutralises spreadsheet formula injection', () => {
    const report = makeReport({
      exhibits: [
        {
          ...EXHIBITS[0]!,
          title: '=HYPERLINK("https://evil.example","click")',
          detail: 'Quotes, commas, and "escapes" inside.',
          citations: [
            ...EXHIBITS[0]!.citations,
            {
              code: 'EV-02',
              quote: 'Most small clinic bookkeeping platforms charge a monthly subscription of 299 dollars per location',
              status: 'verified',
              similarity: 1,
              url: EVIDENCE_ROWS[1]!.url,
            },
          ],
        },
        EXHIBITS[1]!,
      ],
    });
    const env = buildEnvelope({ report, evidence: EVIDENCE_ROWS, runId: RUN_ID });
    const csv = envelopeToCsv(env);
    const lines = csv.slice(1).trimEnd().split('\r\n');
    const exhibitRows = lines.filter((l) => l.includes('exhibit:EX-01'));
    expect(exhibitRows).toHaveLength(2);
    expect(exhibitRows[0]).toContain(',EV-01,');
    expect(exhibitRows[1]).toContain(',EV-02,');
    // Leading '=' is prefixed with an apostrophe so spreadsheets treat it as text.
    expect(exhibitRows[0]).toContain(`"'=HYPERLINK(""https://evil.example"",""click"") — Quotes, commas, and ""escapes"" inside."`);
  });
});

describe('verify-envelope.mjs CLI', () => {
  const cli = path.resolve(process.cwd(), 'scripts/verify-envelope.mjs');
  const plainFile = path.join(tmpDir, 'envelope.json');
  const signedFile = path.join(tmpDir, 'signed.json');
  const tamperedFile = path.join(tmpDir, 'tampered.json');

  const plain = freshEnvelope();
  const signed = freshEnvelope('cli-secret');
  fs.writeFileSync(plainFile, JSON.stringify(plain));
  fs.writeFileSync(signedFile, JSON.stringify(signed));
  const tampered = cloneEnvelope(plain);
  tampered.claims[3]!.text = 'Tampered after the hearing.';
  fs.writeFileSync(tamperedFile, JSON.stringify(tampered));

  const run = (args: string[], input?: string) =>
    spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', input, env: { ...process.env, ENVELOPE_SIGNING_SECRET: '' } });

  it('verifies a valid envelope and exits 0', () => {
    const res = run([plainFile]);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain('VERIFIED');
    expect(res.stdout).toContain('✓ integrity-hash');
    expect(res.stdout).toContain('no signature on envelope');
  });

  it('fails with exit 1 on a tampered envelope', () => {
    const res = run([tamperedFile]);
    expect(res.status).toBe(1);
    expect(res.stdout).toContain('FAILED');
    expect(res.stdout).toContain('✗ integrity-hash');
    expect(res.stdout).toContain('modified after export');
  });

  it('emits machine-readable JSON with --json', () => {
    const res = run([plainFile, '--json']);
    expect(res.status).toBe(0);
    const parsed = JSON.parse(res.stdout) as {
      ok: boolean;
      signature_state: string;
      errors: string[];
      checks: { name: string; ok: boolean; detail: string }[];
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.errors).toEqual([]);
    expect(parsed.signature_state).toBe('absent');
    expect(parsed.checks.every((c) => c.ok)).toBe(true);
    expect(parsed.checks.find((c) => c.name === 'integrity-hash')?.ok).toBe(true);
    expect(parsed.checks.find((c) => c.name === 'claim-sources-in-manifest')?.detail).toContain('21 claims checked');
    expect(parsed.checks.find((c) => c.name === 'evidence-in-manifest')?.detail).toContain('20 items checked');
  });

  it('reads an envelope from stdin when given "-"', () => {
    const res = run(['-', '--json'], JSON.stringify(plain));
    expect(res.status).toBe(0);
    expect(JSON.parse(res.stdout).ok).toBe(true);
  });

  it('verifies a signed envelope with --secret, rejects a wrong secret, and fails without one', () => {
    const good = run([signedFile, '--secret', 'cli-secret', '--json']);
    expect(good.status).toBe(0);
    const goodJson = JSON.parse(good.stdout);
    expect(goodJson.ok).toBe(true);
    expect(goodJson.signature_state).toBe('valid');

    const wrong = run([signedFile, '--secret', 'not-the-secret', '--json']);
    expect(wrong.status).toBe(1);
    const wrongJson = JSON.parse(wrong.stdout);
    expect(wrongJson.ok).toBe(false);
    expect(wrongJson.signature_state).toBe('invalid');

    const missing = run([signedFile, '--json']);
    expect(missing.status).toBe(1);
    const missingJson = JSON.parse(missing.stdout);
    expect(missingJson.signature_state).toBe('unverified');
    expect(missingJson.ok).toBe(false);

    const eq = run([signedFile, '--secret=cli-secret', '--json']);
    expect(eq.status).toBe(0);
    expect(JSON.parse(eq.stdout).ok).toBe(true);
  });

  it('also reads the secret from ENVELOPE_SIGNING_SECRET', () => {
    const res = spawnSync(process.execPath, [cli, signedFile, '--json'], {
      encoding: 'utf8',
      env: { ...process.env, ENVELOPE_SIGNING_SECRET: 'cli-secret' },
    });
    expect(res.status).toBe(0);
    expect(JSON.parse(res.stdout).signature_state).toBe('valid');
  });

  it('returns exit 1 for invalid JSON and exit 2 for a missing file argument', () => {
    const badFile = path.join(tmpDir, 'bad.json');
    fs.writeFileSync(badFile, '{ not json');
    const bad = run([badFile]);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain('Not valid JSON');

    const usage = run([]);
    expect(usage.status).toBe(2);
    expect(usage.stderr).toContain('Usage:');
  });

  it('matches the TypeScript integrity hash exactly (canonicalJson parity)', () => {
    // The CLI duplicates canonicalJson + hash computation; confirm both agree.
    const out = execFileSync(process.execPath, [cli, plainFile, '--json'], {
      encoding: 'utf8',
      env: { ...process.env, ENVELOPE_SIGNING_SECRET: '' },
    });
    expect(JSON.parse(out).checks.find((c: { name: string }) => c.name === 'integrity-hash').ok).toBe(true);
    expect(computeIntegrityHash(plain)).toBe(plain.metadata.integrity_hash);
  });
});

describe('shortHash', () => {
  it('truncates with an ellipsis and tolerates empty values', () => {
    expect(shortHash('abcdef0123456789', 12)).toBe('abcdef012345…');
    expect(shortHash('short', 12)).toBe('short');
    expect(shortHash(undefined)).toBe('');
    expect(shortHash(null)).toBe('');
  });
});
