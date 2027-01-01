// Verifiable Evidence Envelope.
// Binds every AI claim to an exact source pointer and a SHA-256 content hash,
// inspired by ydax/open-evidence-standard ("Citation is Sovereign"). Exports
// recompute an integrity hash over the manifest, evidence and claims so any
// later tampering is detectable offline.

import { createHmac } from 'node:crypto';
import type {
  CitationStatus,
  DebateTranscript,
  EvidenceRow,
  ReportPayload,
  Verdict,
  VerifiedCitation,
} from '@/lib/types';
import { canonicalJson, safeEqual, sha256Hex } from '@/lib/utils/crypto';
import { toCsv } from '@/lib/utils/text';

export const ENVELOPE_SCHEMA = 'auditova.evidence-envelope/v1';
export const ENVELOPE_GENERATOR = 'Auditova Evidence Courtroom v1.0';

export interface EnvelopeCitation {
  evidence_code: string;
  quote: string;
  status: CitationStatus;
  similarity: number;
  matched_text?: string;
  source_url?: string;
}

export interface EnvelopeClaim {
  claim_id: string;
  where: string;
  text: string;
  grounded: boolean;
  citations: EnvelopeCitation[];
}

export interface EnvelopeSource {
  file_id: string;
  evidence_code: string;
  file_name: string;
  url: string;
  source: string;
  source_label: string;
  author?: string | null;
  published_at?: string | null;
  retrieved_at: string;
  file_hash: string;
}

export interface EnvelopeEvidenceItem {
  evidence_id: string;
  file_id: string;
  content: { snippet: string };
  location: {
    source_url: string;
    quote: string;
    match_status: CitationStatus;
    similarity: number;
    matched_text?: string;
  };
  analysis: {
    where: string;
    claim: string;
    grounded: boolean;
  };
}

export interface EnvelopeAssessment {
  verdict: Verdict;
  score: number;
  raw_score: number;
  confidence: string;
  dimensions: {
    key: string;
    name: string;
    weight: number;
    raw_score: number;
    score: number;
    cap_applied: boolean;
    grounded: boolean;
    evidence_codes: string[];
  }[];
  grounding_rate: number;
  citation_accuracy: number;
}

export interface EvidenceEnvelope {
  oes_version: '1.0';
  schema: typeof ENVELOPE_SCHEMA;
  metadata: {
    id: string;
    created_at: string;
    generator: string;
    case_title: string;
    engine: string;
    integrity_hash: string;
    signature?: { alg: 'HMAC-SHA256'; value: string };
  };
  source_manifest: EnvelopeSource[];
  evidence: EnvelopeEvidenceItem[];
  claims: EnvelopeClaim[];
  assessment: EnvelopeAssessment;
}

export interface EnvelopeInput {
  report: ReportPayload;
  evidence: Pick<
    EvidenceRow,
    'code' | 'source' | 'source_label' | 'url' | 'title' | 'author' | 'published_at' | 'snippet' | 'content_hash' | 'retrieved_at'
  >[];
  runId: string;
  createdAt?: string;
  signingSecret?: string;
}

type ClaimPair = { where: string; text: string; grounded: boolean; citations: VerifiedCitation[] };

function debateClaims(debate: DebateTranscript): ClaimPair[] {
  const out: ClaimPair[] = [];
  for (const side of ['prosecution', 'defense'] as const) {
    const brief = debate.opening[side];
    for (const p of brief.points) {
      out.push({ where: `debate.opening.${side}`, text: p.claim, grounded: p.grounded, citations: p.citations });
    }
  }
  for (const round of debate.rounds) {
    for (const side of ['prosecution', 'defense'] as const) {
      for (const p of round[side].points) {
        out.push({ where: `debate.round${round.round}.${side}`, text: p.claim, grounded: p.grounded, citations: p.citations });
      }
    }
  }
  return out;
}

export function extractReportClaims(report: ReportPayload): ClaimPair[] {
  const out: ClaimPair[] = [];
  for (const d of report.scoring.dimensions) {
    out.push({
      where: `dimension:${d.key}`,
      text: `${d.name}: ${d.rationale}`,
      grounded: d.grounded,
      citations: d.citations,
    });
  }
  for (const e of report.exhibits) {
    out.push({
      where: `exhibit:${e.id}`,
      text: `${e.title} — ${e.detail}`,
      grounded: e.grounded,
      citations: e.citations,
    });
  }
  out.push(...debateClaims(report.debate));
  for (const r of report.ruling.reasons) {
    out.push({ where: 'ruling', text: `${r.title} — ${r.detail}`, grounded: r.grounded, citations: r.citations });
  }
  return out;
}

function toEnvelopeCitation(c: {
  code: string;
  quote: string;
  status: CitationStatus;
  similarity: number;
  matched_text?: string;
  url?: string;
}): EnvelopeCitation {
  return {
    evidence_code: c.code,
    quote: c.quote,
    status: c.status,
    similarity: c.similarity,
    ...(c.matched_text ? { matched_text: c.matched_text } : {}),
    ...(c.url ? { source_url: c.url } : {}),
  };
}

/** Content that the integrity hash covers. */
function integrityPayload(env: Pick<EvidenceEnvelope, 'schema' | 'source_manifest' | 'evidence' | 'claims' | 'assessment'>) {
  return {
    schema: env.schema,
    source_manifest: env.source_manifest,
    evidence: env.evidence,
    claims: env.claims,
    assessment: env.assessment,
  };
}

export function computeIntegrityHash(
  env: Pick<EvidenceEnvelope, 'schema' | 'source_manifest' | 'evidence' | 'claims' | 'assessment'>,
): string {
  return sha256Hex(canonicalJson(integrityPayload(env)));
}

export function signIntegrityHash(integrityHash: string, secret: string): string {
  return createHmac('sha256', secret).update(integrityHash).digest('hex');
}

export function buildEnvelope(input: EnvelopeInput): EvidenceEnvelope {
  const { report, runId, evidence } = input;
  const createdAt = input.createdAt ?? report.generated_at ?? new Date().toISOString();
  const evidenceByCode = new Map(evidence.map((e) => [e.code, e]));

  const source_manifest: EnvelopeSource[] = evidence.map((e) => ({
    file_id: e.code,
    evidence_code: e.code,
    file_name: e.title,
    url: e.url,
    source: e.source,
    source_label: e.source_label,
    author: e.author ?? null,
    published_at: e.published_at ? new Date(e.published_at).toISOString() : null,
    retrieved_at: new Date(e.retrieved_at).toISOString(),
    file_hash: e.content_hash,
  }));

  const claimsPairs = extractReportClaims(report);
  const claims: EnvelopeClaim[] = claimsPairs.map((c, i) => ({
    claim_id: `CLM-${String(i + 1).padStart(3, '0')}`,
    where: c.where,
    text: c.text,
    grounded: c.grounded,
    citations: c.citations.map(toEnvelopeCitation),
  }));

  // One evidence item per (claim, verified/failed citation) pair — a flat,
  // auditable list binding claim → source pointer → content hash.
  const evidenceItems: EnvelopeEvidenceItem[] = [];
  claims.forEach((claim, ci) => {
    for (const cit of claim.citations) {
      const doc = evidenceByCode.get(cit.evidence_code);
      if (!doc) continue;
      evidenceItems.push({
        evidence_id: `EV-${String(evidenceItems.length + 1).padStart(4, '0')}`,
        file_id: doc.code,
        content: { snippet: (doc.snippet ?? doc.title).slice(0, 1000) },
        location: {
          source_url: doc.url,
          quote: cit.quote,
          match_status: cit.status,
          similarity: cit.similarity,
          ...(cit.matched_text ? { matched_text: cit.matched_text } : {}),
        },
        analysis: {
          where: claim.where,
          claim: (claimsPairs[ci]?.text ?? '').slice(0, 1000),
          grounded: cit.status === 'verified' || cit.status === 'fuzzy',
        },
      });
    }
  });

  const assessment: EnvelopeAssessment = {
    verdict: report.verdict,
    score: report.score,
    raw_score: report.raw_score,
    confidence: report.confidence,
    dimensions: report.scoring.dimensions.map((d) => ({
      key: d.key,
      name: d.name,
      weight: d.weight,
      raw_score: d.raw_score,
      score: d.score,
      cap_applied: d.cap_applied,
      grounded: d.grounded,
      evidence_codes: d.evidence.map((e) => e.code),
    })),
    grounding_rate: report.citation_audit.grounding_rate,
    citation_accuracy: report.citation_audit.citation_accuracy,
  };

  const unsigned = {
    oes_version: '1.0' as const,
    schema: ENVELOPE_SCHEMA as typeof ENVELOPE_SCHEMA,
    metadata: {
      id: runId,
      created_at: createdAt,
      generator: ENVELOPE_GENERATOR,
      case_title: report.case.title,
      engine: report.engine.label,
    },
    source_manifest,
    evidence: evidenceItems,
    claims,
    assessment,
  };
  const integrity_hash = computeIntegrityHash(unsigned);
  const envelope: EvidenceEnvelope = {
    ...unsigned,
    metadata: { ...unsigned.metadata, integrity_hash },
  };
  if (input.signingSecret) {
    envelope.metadata.signature = {
      alg: 'HMAC-SHA256',
      value: signIntegrityHash(integrity_hash, input.signingSecret),
    };
  }
  return envelope;
}

export interface EnvelopeVerification {
  ok: boolean;
  integrity_ok: boolean;
  signature_ok: boolean | null;
  errors: string[];
}

/** Recompute the integrity hash (and signature, if a secret is supplied). */
export function verifyEnvelope(envelope: EvidenceEnvelope, secret?: string): EnvelopeVerification {
  const errors: string[] = [];
  if (!envelope || envelope.schema !== ENVELOPE_SCHEMA) {
    errors.push('Unknown envelope schema');
    return { ok: false, integrity_ok: false, signature_ok: null, errors };
  }
  const expected = computeIntegrityHash(envelope);
  const actual = envelope.metadata?.integrity_hash ?? '';
  const integrity_ok = expected === actual;
  if (!integrity_ok) errors.push('Integrity hash mismatch — the envelope was modified after generation.');

  let signature_ok: boolean | null = null;
  if (envelope.metadata.signature) {
    if (!secret) {
      errors.push('Envelope carries a signature but no verification secret was supplied.');
      signature_ok = null;
    } else {
      const expectedSig = signIntegrityHash(actual, secret);
      signature_ok = safeEqual(expectedSig, envelope.metadata.signature.value);
      if (!signature_ok) errors.push('Signature mismatch — wrong secret or tampered envelope.');
    }
  }
  return { ok: integrity_ok && signature_ok !== false && errors.length === 0, integrity_ok, signature_ok, errors };
}

/** Flat CSV exports for the envelope (claims + sources). */
export function envelopeToCsv(envelope: EvidenceEnvelope): string {
  const rows: unknown[][] = [
    ['record_type', 'id', 'where', 'claim_or_title', 'grounded', 'evidence_code', 'quote', 'citation_status', 'similarity', 'source_url', 'source', 'file_hash'],
  ];
  for (const c of envelope.claims) {
    if (c.citations.length === 0) {
      rows.push(['claim', c.claim_id, c.where, c.text, c.grounded, '', '', '', '', '', '', '']);
      continue;
    }
    for (const cit of c.citations) {
      const src = envelope.source_manifest.find((s) => s.evidence_code === cit.evidence_code);
      rows.push([
        'claim',
        c.claim_id,
        c.where,
        c.text,
        c.grounded,
        cit.evidence_code,
        cit.quote,
        cit.status,
        cit.similarity,
        cit.source_url ?? src?.url ?? '',
        src?.source_label ?? '',
        src?.file_hash ?? '',
      ]);
    }
  }
  for (const s of envelope.source_manifest) {
    rows.push(['source', s.file_id, '', s.file_name, '', s.evidence_code, '', '', '', s.url, s.source_label, s.file_hash]);
  }
  return toCsv(rows);
}

/** Short human-readable summary of the integrity hash for UI display. */
export function shortHash(hash: string | undefined | null, length = 12): string {
  if (!hash) return '';
  return hash.length <= length ? hash : `${hash.slice(0, length)}…`;
}
