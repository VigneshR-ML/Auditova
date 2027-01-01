// Citation-Faithfulness Guard.
// After the deliberation engine produces claims, every cited source is checked
// against the document actually retrieved during this run. Anything that does
// not appear in the retrieved record is flagged (grounded: false) rather than
// silently trusted. Adapted from the post-generation verification pattern in
// dhruv-15-03/AI-CourtRoom.

import type {
  ArgumentPoint,
  CitationAudit,
  CitationStatus,
  DebateRound,
  DebateTranscript,
  DimensionScore,
  EvidenceRef,
  Exhibit,
  GuardedClaim,
  JudgeReason,
  JudgeRuling,
  SideBrief,
  UnverifiedClaim,
  VerifiedCitation,
} from '@/lib/types';
import { findQuoteInSource } from '@/lib/utils/text';

export interface GuardDoc {
  id?: string;
  code: string;
  url: string;
  title: string;
  source: string;
  source_label: string;
  content: string;
  snippet?: string | null;
}

export type DocIndex = Map<string, GuardDoc>;

const MIN_QUOTE_LENGTH = 8;

export function indexDocs(docs: GuardDoc[]): DocIndex {
  const map: DocIndex = new Map();
  for (const doc of docs) map.set(doc.code, doc);
  return map;
}

/** Verify a single reference against the retrieved documents. */
export function verifyCitation(ref: EvidenceRef, docs: DocIndex): VerifiedCitation {
  const code = String(ref?.code ?? '').trim();
  const quote = String(ref?.quote ?? '').trim();
  const doc = docs.get(code);
  const base: VerifiedCitation = {
    code,
    quote,
    status: 'missing_source' as CitationStatus,
    similarity: 0,
  };
  if (!doc) return base;

  const enriched: VerifiedCitation = {
    ...base,
    evidence_id: doc.id,
    url: doc.url,
    title: doc.title,
    source: doc.source,
    source_label: doc.source_label,
  };

  if (quote.length < MIN_QUOTE_LENGTH) {
    return { ...enriched, status: 'unverified', similarity: 0 };
  }

  const haystack = doc.snippet ? `${doc.content}\n${doc.snippet}` : doc.content;
  const match = findQuoteInSource(quote, haystack);
  return {
    ...enriched,
    status: match.status,
    similarity: match.similarity,
    matched_text: match.matchedText,
  };
}

/** Verify every citation attached to a claim. A claim is grounded only if it cites at least one source and every citation checks out. */
export function guardClaim(refs: EvidenceRef[], docs: DocIndex): GuardedClaim {
  const list = Array.isArray(refs) ? refs.filter((r) => r && typeof r === 'object') : [];
  const citations = list.map((ref) => verifyCitation(ref, docs));
  const unverified = citations.filter((c) => c.status === 'unverified' || c.status === 'missing_source');
  return {
    grounded: citations.length > 0 && unverified.length === 0,
    citations,
    unverified_count: unverified.length,
  };
}

/** Verified-only refs, used for scoring caps and downstream reliance. */
export function verifiedRefs(claim: GuardedClaim): EvidenceRef[] {
  return claim.citations
    .filter((c) => c.status === 'verified' || c.status === 'fuzzy')
    .map((c) => ({ code: c.code, quote: c.quote }));
}

export function guardExhibits(exhibits: Exhibit[], docs: DocIndex): Exhibit[] {
  return exhibits.map((ex) => {
    const guarded = guardClaim(ex.evidence ?? [], docs);
    return {
      ...ex,
      ...guarded,
      evidence: verifiedRefs(guarded),
      // Only attach a URL that comes from a citation whose quote actually
      // checked out — never keep an unverified model-supplied link on an
      // exhibit whose evidence was rejected.
      primary_url: guarded.citations.find(
        (c) => (c.status === 'verified' || c.status === 'fuzzy') && c.url,
      )?.url,
    };
  });
}

export function guardDimensions(dimensions: DimensionScore[], docs: DocIndex): DimensionScore[] {
  return dimensions.map((dim) => {
    const guarded = guardClaim(dim.evidence ?? [], docs);
    return {
      ...dim,
      ...guarded,
      evidence: verifiedRefs(guarded),
    };
  });
}

function guardPoint(point: ArgumentPoint, docs: DocIndex): ArgumentPoint {
  const guarded = guardClaim(point.evidence ?? [], docs);
  return { ...point, ...guarded, evidence: verifiedRefs(guarded) };
}

function guardBrief(brief: SideBrief, docs: DocIndex): SideBrief {
  return { ...brief, points: brief.points.map((p) => guardPoint(p, docs)) };
}

export function guardDebate(debate: DebateTranscript, docs: DocIndex): DebateTranscript {
  return {
    opening: {
      prosecution: guardBrief(debate.opening.prosecution, docs),
      defense: guardBrief(debate.opening.defense, docs),
    },
    rounds: debate.rounds.map(
      (round): DebateRound => ({
        round: round.round,
        prosecution: guardBrief(round.prosecution, docs),
        defense: guardBrief(round.defense, docs),
      }),
    ),
  };
}

function guardReason(reason: JudgeReason, docs: DocIndex): JudgeReason {
  const guarded = guardClaim(reason.evidence ?? [], docs);
  return { ...reason, ...guarded, evidence: verifiedRefs(guarded) };
}

export function guardRuling(ruling: JudgeRuling, docs: DocIndex): JudgeRuling {
  const reasons = ruling.reasons.map((r) => guardReason(r, docs));
  return {
    ...ruling,
    reasons,
    claims_verified: reasons.length > 0 && reasons.every((r) => r.grounded),
  };
}

// ── Audit aggregation ────────────────────────────────────────────────────────

export interface ClaimRecord {
  where: string;
  claim: string;
  guard: GuardedClaim;
}

export function collectDebateClaims(debate: DebateTranscript): ClaimRecord[] {
  const out: ClaimRecord[] = [];
  for (const side of ['prosecution', 'defense'] as const) {
    for (const p of debate.opening[side].points) {
      out.push({ where: `debate.opening.${side}`, claim: p.claim, guard: p });
    }
  }
  for (const round of debate.rounds) {
    for (const side of ['prosecution', 'defense'] as const) {
      for (const p of round[side].points) {
        out.push({ where: `debate.round${round.round}.${side}`, claim: p.claim, guard: p });
      }
    }
  }
  return out;
}

export function collectClaimRecords(input: {
  dimensions: DimensionScore[];
  exhibits: Exhibit[];
  debate: DebateTranscript;
  ruling: JudgeRuling;
}): ClaimRecord[] {
  const out: ClaimRecord[] = [];
  for (const d of input.dimensions) {
    out.push({ where: `dimension:${d.key}`, claim: `${d.name}: ${d.rationale}`, guard: d });
  }
  for (const e of input.exhibits) {
    out.push({ where: `exhibit:${e.id}`, claim: e.title, guard: e });
  }
  out.push(...collectDebateClaims(input.debate));
  for (const r of input.ruling.reasons) {
    out.push({ where: 'ruling', claim: r.title, guard: r });
  }
  return out;
}

/**
 * Summarise grounding across every generated claim. `groundingRate` is the
 * share of claims whose citations all trace back to retrieved documents.
 * `citationAccuracy` is the share of individual citations that verified.
 */
export function buildCitationAudit(claims: ClaimRecord[]): CitationAudit {
  let grounded = 0;
  let verified = 0;
  let fuzzy = 0;
  let unverified = 0;
  let missing = 0;
  const problems: UnverifiedClaim[] = [];

  for (const c of claims) {
    const total = c.guard.citations.length;
    if (c.guard.grounded) grounded++;
    for (const cit of c.guard.citations) {
      if (cit.status === 'verified') verified++;
      else if (cit.status === 'fuzzy') fuzzy++;
      else if (cit.status === 'unverified') unverified++;
      else missing++;
    }
    if (!c.guard.grounded) {
      const issues: string[] = [];
      if (total === 0) issues.push('No citation attached');
      for (const cit of c.guard.citations) {
        if (cit.status === 'missing_source') issues.push(`Unknown source ${cit.code || '(none)'}`);
        else if (cit.status === 'unverified')
          issues.push(`Quote not found in ${cit.code || 'source'} (${Math.round(cit.similarity * 100)}% match)`);
      }
      problems.push({ where: c.where, claim: c.claim.slice(0, 400), issues });
    }
  }

  const totalClaims = claims.length;
  const totalCitations = verified + fuzzy + unverified + missing;
  const grounding_rate = totalClaims === 0 ? 0 : round3(grounded / totalClaims);
  const citation_accuracy = totalCitations === 0 ? 0 : round3((verified + fuzzy) / totalCitations);

  return {
    total_claims: totalClaims,
    grounded_claims: grounded,
    ungrounded_claims: totalClaims - grounded,
    total_citations: totalCitations,
    verified,
    fuzzy,
    unverified,
    missing_source: missing,
    grounding_rate,
    citation_accuracy,
    passed: totalClaims > 0 && grounding_rate >= 0.8,
    unverified_claims: problems,
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
