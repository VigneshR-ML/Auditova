import { describe, it, expect } from 'vitest';
import {
  indexDocs,
  guardClaim,
  verifyCitation,
  guardDimensions,
  guardExhibits,
  guardDebate,
  guardRuling,
  collectClaimRecords,
  buildCitationAudit,
  type GuardDoc,
} from '@/lib/courtroom/verify';
import type {
  ArgumentPoint,
  DebateRound,
  DebateTranscript,
  DimensionScore,
  Exhibit,
  JudgeRuling,
  SideBrief,
} from '@/lib/types';

const DOC_CONTENT =
  'Independent dental clinics reconcile insurance payments and clinic ledgers by hand in spreadsheets, which takes days each month and leads to missed payments and expensive accounting fixes. Practice managers say the month-end close is the worst part of the job. Owners already pay bookkeepers between 400 and 900 dollars a month for cleanup.';

const DOC: GuardDoc = {
  code: 'EV-01',
  url: 'https://news.ycombinator.com/item?id=1',
  title: 'Dental clinic bookkeeping is stuck in spreadsheets',
  source: 'hn',
  source_label: 'Hacker News',
  content: DOC_CONTENT,
};

const DOC2: GuardDoc = {
  code: 'EV-02',
  url: 'https://example.com/pricing',
  title: 'Bookkeeping platforms pricing',
  source: 'web',
  source_label: 'Web',
  content: 'Most small clinic bookkeeping platforms charge a monthly subscription of 299 dollars per location.',
};

const docs = indexDocs([DOC, DOC2]);

function makeDimension(overrides: Partial<DimensionScore> = {}): DimensionScore {
  return {
    key: 'pain_intensity',
    name: 'Pain intensity',
    weight: 12,
    description: 'How acutely the target customer feels the problem.',
    score: 60,
    raw_score: 60,
    rationale: 'Clinics reconcile ledgers by hand in spreadsheets.',
    confidence: 'medium',
    evidence: [{ code: 'EV-01', quote: 'reconcile insurance payments and clinic ledgers by hand in spreadsheets' }],
    evidence_limited: false,
    cap_applied: false,
    band: 'Adequate',
    grounded: false,
    citations: [],
    unverified_count: 0,
    ...overrides,
  };
}

function makeExhibit(overrides: Partial<Exhibit> = {}): Exhibit {
  return {
    id: 'EX-01',
    kind: 'pain_point',
    title: 'Month-end close is manual',
    detail: 'Clinic staff reconcile payments by hand each month.',
    strength: 'moderate',
    evidence: [{ code: 'EV-01', quote: 'Practice managers say the month-end close is the worst part of the job' }],
    grounded: false,
    citations: [],
    unverified_count: 0,
    ...overrides,
  };
}

const verifiedPoint = (id: string, side: ArgumentPoint['side'], claim: string): ArgumentPoint => ({
  id,
  side,
  claim,
  weight: 'major',
  evidence: [{ code: 'EV-01', quote: 'Practice managers say the month-end close is the worst part of the job' }],
  grounded: false,
  citations: [],
  unverified_count: 0,
});

const fabricatedPoint = (id: string, side: ArgumentPoint['side'], claim: string): ArgumentPoint => ({
  id,
  side,
  claim,
  weight: 'minor',
  evidence: [{ code: 'EV-01', quote: 'Clinics spend nine million dollars a year on this' }],
  grounded: false,
  citations: [],
  unverified_count: 0,
});

const emptyPoint = (id: string, side: ArgumentPoint['side'], claim: string): ArgumentPoint => ({
  id,
  side,
  claim,
  weight: 'minor',
  evidence: [],
  grounded: false,
  citations: [],
  unverified_count: 0,
});

function brief(thesis: string, points: ArgumentPoint[]): SideBrief {
  return { thesis, points };
}

function makeDebate(): DebateTranscript {
  const round: DebateRound = {
    round: 1,
    prosecution: brief('The pain is real and documented', [
      verifiedPoint('P-R1-1', 'prosecution', 'The pain is real and documented'),
    ]),
    defense: brief('Owners already pay for manual bookkeeping', [
      verifiedPoint('D-R1-1', 'defense', 'Owners already pay for manual bookkeeping'),
    ]),
  };
  return {
    opening: {
      prosecution: brief('Closing the books is painful for clinic managers', [
        verifiedPoint('P-O-1', 'prosecution', 'Closing the books is painful for clinic managers'),
      ]),
      defense: brief('The manual work already has a budget line', [
        verifiedPoint('D-O-1', 'defense', 'The manual work already has a budget line'),
      ]),
    },
    rounds: [round],
  };
}

function makeRuling(reasons: JudgeRuling['reasons']): JudgeRuling {
  return {
    verdict: 'PIVOT',
    headline: 'Change the wedge before building',
    reasoning: 'The public record shows real pain but thin proof of budget ownership.',
    reasons,
    kill_assumption: {
      assumption: 'Clinic owners do not control the bookkeeping budget.',
      why: 'Office managers often route spend through an accountant.',
      test: 'Call ten clinic managers.',
    },
    change_conditions: ['Five paid pilots within a month.'],
    action_plan: [{ day: 'Days 1–14', action: 'Run ten buyer interviews.', success_metric: 'Five paid pilots' }],
    pivots: [{ type: 'Buyer', description: 'Sell to the accounting firm serving clinics.' }],
    confidence: 'medium',
    claims_verified: false,
  };
}

const verifiedReason: JudgeRuling['reasons'][number] = {
  title: 'Clinics already pay for bookkeeping',
  detail: 'Owners already pay bookkeepers every month.',
  evidence: [{ code: 'EV-01', quote: 'Owners already pay bookkeepers between 400 and 900 dollars a month for cleanup' }],
  grounded: false,
  citations: [],
  unverified_count: 0,
};

describe('verifyCitation / guardClaim', () => {
  it('verifies a citation whose quote appears in the retrieved document', () => {
    const c = verifyCitation({ code: 'EV-01', quote: 'Practice managers say the month-end close is the worst part of the job' }, docs);
    expect(c.status).toBe('verified');
    expect(c.similarity).toBe(1);
    expect(c.url).toBe(DOC.url);
    expect(c.matched_text?.toLowerCase()).toContain('month-end close');
  });

  it('flags a quote absent from the document as unverified with a similarity score', () => {
    const c = verifyCitation({ code: 'EV-01', quote: 'Clinics spend nine million dollars a year on this' }, docs);
    expect(c.status).toBe('unverified');
    expect(c.similarity).toBeLessThan(0.9);
    expect(c.url).toBe(DOC.url);
  });

  it('flags citations to documents outside the dossier as missing_source', () => {
    const c = verifyCitation({ code: 'EV-404', quote: 'Anything at all from a phantom source' }, docs);
    expect(c.status).toBe('missing_source');
    expect(c.similarity).toBe(0);
    expect(c.url).toBeUndefined();
  });

  it('marks a claim grounded only when it has ≥1 citation and every citation checks out', () => {
    const ok = guardClaim([{ code: 'EV-01', quote: 'Owners already pay bookkeepers' }], docs);
    expect(ok.grounded).toBe(true);
    expect(ok.unverified_count).toBe(0);
    expect(ok.citations).toHaveLength(1);

    const noCitations = guardClaim([], docs);
    expect(noCitations.grounded).toBe(false);
    expect(noCitations.citations).toHaveLength(0);

    const oneBad = guardClaim(
      [
        { code: 'EV-01', quote: 'Owners already pay bookkeepers' },
        { code: 'EV-01', quote: 'This sentence was invented by a confident model' },
      ],
      docs,
    );
    expect(oneBad.grounded).toBe(false);
    expect(oneBad.unverified_count).toBe(1);
    expect(oneBad.citations[0]?.status).toBe('verified');
    expect(oneBad.citations[1]?.status).toBe('unverified');
  });

  it('accepts minor paraphrase as fuzzy and still counts the claim as grounded', () => {
    const res = guardClaim(
      [
        {
          code: 'EV-01',
          quote: 'Independent dental clinics reconcile insurance payments and clinic ledgers by hand in spreadsheets, which takes weeks each month',
        },
      ],
      docs,
    );
    expect(res.citations[0]?.status).toBe('fuzzy');
    expect(res.grounded).toBe(true);
  });
});

describe('guardDimensions / guardExhibits', () => {
  it('strips unverified evidence refs from dimensions, keeping only verified or fuzzy citations', () => {
    const guarded = guardDimensions(
      [
        makeDimension({
          evidence: [
            { code: 'EV-01', quote: 'Independent dental clinics reconcile insurance payments and clinic ledgers by hand in spreadsheets' },
            { code: 'EV-01', quote: 'An entirely made-up finding that never appears' },
            { code: 'EV-404', quote: 'Missing document quote' },
          ],
        }),
      ],
      docs,
    )[0]!;
    expect(guarded.grounded).toBe(false); // one citation failed → claim not fully grounded
    expect(guarded.unverified_count).toBe(2);
    expect(guarded.evidence).toHaveLength(1);
    expect(guarded.evidence[0]?.quote).toContain('reconcile insurance payments');
  });

  it('leaves a dimension with no citations ungrounded and its evidence list empty', () => {
    const guarded = guardDimensions([makeDimension({ evidence: [] })], docs)[0]!;
    expect(guarded.grounded).toBe(false);
    expect(guarded.evidence).toEqual([]);
  });

  it('guards exhibits and attaches the primary URL of the first verified citation', () => {
    const [ex] = guardExhibits([makeExhibit()], docs);
    expect(ex?.grounded).toBe(true);
    expect(ex?.primary_url).toBe(DOC.url);
    expect(ex?.evidence).toHaveLength(1);

    const [bad] = guardExhibits([makeExhibit({ evidence: [{ code: 'EV-01', quote: 'Invented exhibit text here' }] })], docs);
    expect(bad?.grounded).toBe(false);
    expect(bad?.evidence).toEqual([]);
    expect(bad?.primary_url).toBeUndefined();
  });
});

describe('guardDebate / guardRuling', () => {
  it('guards opening statements and every cross-examination round', () => {
    const guarded = guardDebate(makeDebate(), docs);
    expect(guarded.opening.prosecution.points[0]?.grounded).toBe(true);
    expect(guarded.opening.defense.points[0]?.grounded).toBe(true);
    expect(guarded.rounds[0]?.prosecution.points[0]?.grounded).toBe(true);
    expect(guarded.rounds[0]?.defense.points[0]?.grounded).toBe(true);
    expect(guarded.rounds[0]?.prosecution.thesis).toBe('The pain is real and documented');
  });

  it('drops fabricated citations from debate points and marks them ungrounded', () => {
    const debate = makeDebate();
    debate.opening.prosecution.points.push(
      fabricatedPoint('P-O-2', 'prosecution', 'Clinics lose millions to this'),
    );
    debate.opening.defense.points.push(emptyPoint('D-O-2', 'defense', 'No evidence needed for this claim'));
    const guarded = guardDebate(debate, docs);
    const fake = guarded.opening.prosecution.points[1]!;
    expect(fake.grounded).toBe(false);
    expect(fake.evidence).toEqual([]);
    const empty = guarded.opening.defense.points[1]!;
    expect(empty.grounded).toBe(false);
  });

  it('marks the ruling grounded only when all its reasons cite real sources', () => {
    const good = guardRuling(makeRuling([verifiedReason]), docs);
    expect(good.claims_verified).toBe(true);
    expect(good.reasons[0]?.grounded).toBe(true);

    const bad = guardRuling(
      makeRuling([
        verifiedReason,
        { ...verifiedReason, title: 'Made up reason', evidence: [{ code: 'EV-01', quote: 'Never said anywhere in the text' }] },
      ]),
      docs,
    );
    expect(bad.claims_verified).toBe(false);
    expect(bad.reasons[1]?.grounded).toBe(false);
  });
});

describe('buildCitationAudit', () => {
  function records(groundedCount: number, ungrounded: number) {
    const recs = [];
    for (let i = 0; i < groundedCount; i++) {
      recs.push({
        where: `dimension:d${i}`,
        claim: `grounded claim ${i}`,
        guard: guardClaim([{ code: 'EV-01', quote: 'Practice managers say the month-end close is the worst part of the job' }], docs),
      });
    }
    for (let i = 0; i < ungrounded; i++) {
      recs.push({
        where: `exhibit:bad${i}`,
        claim: `ungrounded claim ${i}`,
        guard: guardClaim([{ code: 'EV-01', quote: 'A fabricated claim that does not exist' }], docs),
      });
    }
    return recs;
  }

  it('passes at a grounding rate of exactly 0.80', () => {
    const audit = buildCitationAudit(records(4, 1));
    expect(audit.total_claims).toBe(5);
    expect(audit.grounded_claims).toBe(4);
    expect(audit.ungrounded_claims).toBe(1);
    expect(audit.grounding_rate).toBe(0.8);
    expect(audit.passed).toBe(true);
  });

  it('fails below 0.80 and lists each ungrounded claim with its issue', () => {
    const audit = buildCitationAudit(records(3, 2));
    expect(audit.grounding_rate).toBe(0.6);
    expect(audit.passed).toBe(false);
    expect(audit.ungrounded_claims).toBe(2);
    expect(audit.unverified_claims).toHaveLength(2);
    expect(audit.unverified_claims[0]?.issues.join(' ')).toMatch(/Quote not found in EV-01/);
  });

  it('reports missing citations and unknown sources distinctly', () => {
    const recs = [
      { where: 'a', claim: 'no cite', guard: guardClaim([], docs) },
      { where: 'b', claim: 'bad source', guard: guardClaim([{ code: 'EV-99', quote: 'quote text here' }], docs) },
    ];
    const audit = buildCitationAudit(recs);
    expect(audit.missing_source).toBe(1);
    expect(audit.verified + audit.fuzzy + audit.unverified + audit.missing_source).toBe(audit.total_citations);
    expect(audit.citation_accuracy).toBe(0);
    expect(audit.unverified_claims[0]?.issues).toContain('No citation attached');
    expect(audit.unverified_claims[1]?.issues.join(' ')).toMatch(/Unknown source EV-99/);
  });

  it('handles an empty claim set without dividing by zero', () => {
    const audit = buildCitationAudit([]);
    expect(audit.total_claims).toBe(0);
    expect(audit.grounding_rate).toBe(0);
    expect(audit.citation_accuracy).toBe(0);
    expect(audit.passed).toBe(false);
  });

  it('collects claims from dimensions, exhibits, debate and ruling reasons', () => {
    const dims = guardDimensions([makeDimension()], docs);
    const exhibits = guardExhibits([makeExhibit()], docs);
    const debate = guardDebate(makeDebate(), docs);
    const ruling = guardRuling(makeRuling([verifiedReason]), docs);
    const recs = collectClaimRecords({ dimensions: dims, exhibits, debate, ruling });
    // 1 dimension + 1 exhibit + 2 opening points + 2 round points + 1 judge reason = 7
    expect(recs).toHaveLength(7);
    const audit = buildCitationAudit(recs);
    expect(audit.grounding_rate).toBe(1);
    expect(audit.passed).toBe(true);
    expect(audit.unverified_claims).toHaveLength(0);
  });
});
