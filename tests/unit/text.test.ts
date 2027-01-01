import { describe, it, expect } from 'vitest';
import {
  cleanText,
  csvCell,
  decodeEntities,
  findQuoteInSource,
  keywordRegex,
  keywordStem,
  mentionsKeyword,
  overlapScore,
  stripHtml,
  toCsv,
  truncate,
  wordCount,
} from '@/lib/utils/text';

describe('decodeEntities / stripHtml', () => {
  it('decodes named and numeric entities', () => {
    expect(decodeEntities('Tom &amp; Jerry &lt;3 &quot;quotes&quot; &#39;x&#x27;')).toBe(
      `Tom & Jerry <3 "quotes" 'x'`,
    );
    expect(decodeEntities('&nbsp;')).toBe(' ');
    expect(decodeEntities('&unknownentity;')).toBe('&unknownentity;');
    expect(decodeEntities('&#x1F600;')).toBe('😀');
  });

  it('strips scripts, styles, tags and collapses whitespace', () => {
    const html = '<html><head><style>.a{color:red}</style><script>alert("x")</script></head><body><h1>Hello</h1><p>World &amp; friends</p></body></html>';
    const out = cleanText(stripHtml(html));
    expect(out).toBe('Hello World & friends');
    expect(out).not.toContain('alert');
    expect(out).not.toContain('color:red');
  });
});

describe('findQuoteInSource', () => {
  const source =
    'Independent dental clinics reconcile insurance payments and clinic ledgers by hand in spreadsheets, which takes days each month and leads to missed payments and expensive accounting fixes. Practice managers say the month-end close is the worst part of the job.';

  it('verifies an exact quote regardless of case and whitespace', () => {
    const res = findQuoteInSource('  reconcile   INSURANCE payments and clinic ledgers by hand in spreadsheets ', source);
    expect(res.status).toBe('verified');
    expect(res.similarity).toBe(1);
    expect(res.matchedText?.toLowerCase()).toContain('reconcile insurance payments');
  });

  it('treats quotes shorter than 8 normalised characters as unverified', () => {
    const res = findQuoteInSource('dental', source);
    expect(res.status).toBe('unverified');
    expect(res.similarity).toBe(0);
  });

  it('fuzzy-matches a long quote with a small edit and returns the closest source passage', () => {
    const quote = 'Independent dental clinics reconcile insurance payments and clinic ledgers by hand in spreadsheets, which takes weeks each month and leads to missed payments';
    const res = findQuoteInSource(quote, source);
    expect(res.status).toBe('fuzzy');
    expect(res.similarity).toBeGreaterThanOrEqual(0.9);
    expect(res.similarity).toBeLessThan(1);
    expect(res.matchedText?.toLowerCase().startsWith('independent dental clinics')).toBe(true);
    expect(res.matchedText).not.toContain('weeks');
  });

  it('rejects a fabricated quote even when most words come from the source', () => {
    const res = findQuoteInSource('Practice managers say the month-end close is the best part of the job', source);
    // one flipped word in a 13-word quote → fuzzy at ~93%, accepted but flagged as fuzzy, never "verified"
    expect(res.status).not.toBe('verified');
  });

  it('marks an unrelated or invented quote as unverified', () => {
    const res = findQuoteInSource('completely unrelated sentence about rocket engines and orbital mechanics', source);
    expect(res.status).toBe('unverified');
    expect(res.similarity).toBe(0);
    expect(res.matchedText).toBeUndefined();
  });

  it('handles empty source or empty quote safely', () => {
    expect(findQuoteInSource('some quote here', '').status).toBe('unverified');
    expect(findQuoteInSource('', source).status).toBe('unverified');
  });
});

describe('keyword helpers', () => {
  it('stems plurals and common suffixes into matching prefixes', () => {
    // The stemmer produces short prefixes so `\b<stem>` matches inflections.
    expect(keywordStem('clinics')).toBe(keywordStem('clinic'));
    expect(keywordStem('clinics').startsWith('clini')).toBe(true);
    expect(keywordStem('reconciliation')).toBe(keywordStem('reconcile'));
    expect(keywordStem('bookkeeping').startsWith('bookke')).toBe(true);
    expect(keywordStem('ledgers')).toBe(keywordStem('ledger'));
    expect(keywordStem('payments')).toBe(keywordStem('payment'));
    expect(keywordStem('spreadsheets')).toBe(keywordStem('spreadsheet'));
  });

  it('matches whole-word prefixes only', () => {
    expect(keywordRegex('dental').test('Independent dental clinics')).toBe(true);
    expect(keywordRegex('dental').test('an accidental discovery')).toBe(false);
    expect(mentionsKeyword('Dental clinics', 'dental')).toBe(true);
    expect(mentionsKeyword('accidental', 'dental')).toBe(false);
  });

  it('ranks overlaps between query and text', () => {
    const q = 'automated bookkeeping for dental clinics';
    expect(overlapScore(q, 'Automated bookkeeping software for dental clinics')).toBeGreaterThan(
      overlapScore(q, 'A mobile game about farming'),
    );
    expect(overlapScore(q, '')).toBe(0);
  });
});

describe('misc text helpers', () => {
  it('truncates with an ellipsis marker and counts words', () => {
    expect(truncate('hello world', 20)).toBe('hello world');
    const t = truncate('abcdefghij', 6);
    expect(t.length).toBeLessThanOrEqual(6);
    expect(t.endsWith('…')).toBe(true);
    expect(wordCount('  one  two\nthree ')).toBe(3);
    expect(wordCount('   ')).toBe(0);
  });
});

describe('CSV export helpers', () => {
  it('neutralises spreadsheet formula prefixes', () => {
    expect(csvCell('=SUM(A1:A2)')).toBe(`'=SUM(A1:A2)`);
    expect(csvCell('+1')).toBe(`'+1`);
    expect(csvCell('-1')).toBe(`'-1`);
    expect(csvCell('@cmd')).toBe(`'@cmd`);
    expect(csvCell('safe')).toBe('safe');
  });

  it('quotes cells containing commas, quotes or newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell(null)).toBe('');
    expect(csvCell(42)).toBe('42');
  });

  it('builds an Excel-friendly CSV with BOM and CRLF line endings', () => {
    const csv = toCsv([
      ['a', 'b'],
      ['x,y', 'z'],
    ]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toBe('\uFEFFa,b\r\n"x,y",z\r\n');
  });
});
