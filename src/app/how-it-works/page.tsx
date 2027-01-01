import Link from 'next/link';
import { ArrowRight, Check } from 'lucide-react';
import type { Metadata } from 'next';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { Mark } from '@/components/report/Section';
import { DIMENSIONS, EVIDENCE_CAP, TOTAL_WEIGHT, WEIGHTS_VERSION } from '@/lib/courtroom/scoring';

export const metadata: Metadata = {
  title: 'How it works',
  description:
    'The Auditova method: founder grilling, facet-decomposed retrieval with a strict relevance gate, 14 weighted dimensions, adversarial debate, a citation-faithfulness guard with a 30-point evidence cap, and a verifiable Evidence Envelope.',
};

const pad2 = (n: number) => String(n).padStart(2, '0');

function DotMatrix() {
  return (
    <span className="dot-matrix" aria-hidden="true">
      {Array.from({ length: 64 }, (_, i) => (
        <i key={i} />
      ))}
    </span>
  );
}

const TOC = [
  'Research philosophy',
  'The grilling intake',
  'Facet-decomposed retrieval',
  'The relevance gate',
  'Exhibits',
  'The scorecard',
  'The hearing',
  'The citation guard',
  'The ruling',
  'The Evidence Envelope',
  'Sources',
  'Honest limits',
];

const KEYLESS_SOURCES: Array<[string, string, string, string]> = [
  ['Hacker News (Algolia)', 'Communities', 'Keyless API', 'Founder and practitioner complaints, Show HN launches, “Ask HN” demand threads.'],
  ['Reddit (OAuth / PullPush)', 'Communities', 'Key required', 'Subreddit and thread search for unfiltered customer pain. Without credentials the source is reported as skipped.'],
  ['GitHub', 'Builders', 'Keyless API', 'Open-source competitors, adjacent tools and issue threads that show real workflows.'],
  ['Wikipedia', 'Background', 'Keyless API', 'Market background and definitional context for the category.'],
  ['arXiv', 'Research', 'Keyless API', 'Research signals for technical or scientific ideas.'],
  ['PubMed', 'Research', 'Keyless API', 'Clinical evidence when the idea is medical.'],
  ['Product Hunt', 'Builders', 'Keyless API', 'Launch history and positioning of direct competitors.'],
  ['Your submitted links', 'Filing', 'Secure fetch', 'Landing pages, decks, demos or repos you attach to the filing — scraped through the same gate.'],
  ['Exa · Tavily · Brave · Serper', 'Open web', 'Key required', 'Domain-scoped search for pricing complaints, reviews, market reports and postmortems. One provider, in that order.'],
  ['LLM providers', 'Deliberation', 'Key required', 'OpenAI, Anthropic, Google, OpenRouter, Groq or Ollama — for deliberation and writing, never for inventing evidence.'],
];

const LIMITS = [
  {
    t: 'Public evidence is not the whole market',
    d: 'Private data, your customer conversations and proprietary research never appear in public sources. A thin public record may understate a real opportunity — which is why the report separates “no evidence found” from “evidence of absence”.',
  },
  {
    t: 'Search coverage depends on the sources',
    d: 'Without a web-search key, retrieval is limited to keyless public APIs and your own links. A hearing can only cite what it could actually reach — and says so in the report.',
  },
  {
    t: 'The score is a rubric, not a prophecy',
    d: 'Weights are a judgement about what matters for early-stage ventures. Use the scorecard as a structured argument to interrogate, not as an expected-return calculation.',
  },
  {
    t: 'Snapshots age',
    d: 'A sealed report reflects what was retrievable at the moment it ran, with hashes to prove it. Markets, competitors and prices move; re-run the hearing when the facts change.',
  },
];

export default function HowItWorksPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="public-page methodology-page">
        <section className="method-cover">
          <DotMatrix />
          <div>
            <span className="figure-label">AUDITOVA METHOD / {WEIGHTS_VERSION}</span>
            <h1>Every conclusion is an argument with a record.</h1>
            <p>
              This is the pipeline with a burden of proof: what was grilled, what was searched, what was kept, what
              each argument quoted, whether the quote was found in the source, and how the final number was
              calculated — including where it stops.
            </p>
          </div>
          <div className="method-index">
            <span>12 FIGURES</span>
            <span>14 DIMENSIONS</span>
            <span>0.70 RELEVANCE FLOOR</span>
          </div>
        </section>

        <section className="method-body">
          <aside className="method-toc">
            <span>CONTENTS</span>
            {TOC.map((item, index) => (
              <a href={`#method-${index}`} key={item}>
                {pad2(index + 1)} {item}
              </a>
            ))}
          </aside>

          <div className="method-content">
            <section className="method-section" id="method-0">
              <span>FIG 01</span>
              <h2>Research philosophy</h2>
              <div>
                <p>
                  Auditova does not decide whether an idea is good. It creates a traceable record of what current
                  public evidence supports, contradicts or leaves unknown — a time-bound decision aid, not a
                  forecast. Every stage leaves an audit trail, and every stage can fail honestly.
                </p>
              </div>
            </section>

            <section className="method-section" id="method-1">
              <span>FIG 02</span>
              <h2>The grilling intake</h2>
              <div>
                <p>
                  A raw one-line pitch is never searched directly. First the founder is grilled — with an unbounded
                  decision tree of unvalidated assumptions covering the exact customer, the acute pain and current
                  workaround, willingness to pay, distribution, and the riskiest failure modes. Speak or type; the
                  interrogation keeps going until every branch is resolved.
                </p>
                <p>
                  The result is a Validated Idea Brief: ICP, problem, workaround, solution, pricing, competitors,
                  distribution, key claims and the riskiest assumption. Only then does retrieval begin.
                </p>
              </div>
            </section>

            <section className="method-section" id="method-2">
              <span>FIG 03</span>
              <h2>Facet-decomposed retrieval</h2>
              <div>
                <p>
                  The brief is decomposed into 4–6 targeted search facets — never the raw pitch: the persona plus pain
                  and its workarounds on communities, competitor pricing complaints, market size and growth, failure
                  postmortems of similar models, and the specific factual claims the founder made.
                </p>
                <p>
                  Each facet is domain-scoped (reddit.com, ycombinator.com, g2.com, capterra.com, arxiv.org,
                  pubmed.ncbi.nlm.nih.gov when medical, plus reputable industry sources) so generic SEO spam cannot
                  drown out high-signal discussions. Pages are fully scraped to markdown — search snippets alone are
                  never treated as evidence.
                </p>
              </div>
            </section>

            <section className="method-section" id="method-3">
              <span>FIG 04</span>
              <h2>The relevance gate</h2>
              <div>
                <p>
                  Before anything reaches the courtroom, every scraped page is scored 0.0–1.0 on three axes: does it
                  match the exact customer segment, does it address the specific problem or claim, and does it carry
                  concrete evidence (a user quote, pricing data, a study, a postmortem) rather than generic advice.
                  Anything below 0.70 is hard-dropped.
                </p>
                <p>
                  If fewer than 4 high-confidence sources survive, the pipeline rewrites the weakest facets and tries
                  again — at most 2 refinements. Whatever the outcome, the audit records every attempt: queries run,
                  pages discovered, scraped, kept and dropped.
                </p>
              </div>
            </section>

            <section className="method-section" id="method-4">
              <span>FIG 05</span>
              <h2>Exhibits</h2>
              <div>
                <p>
                  Surviving documents are classified into pain points, demand signals, pricing signals, competitors,
                  market signals and risk signals. The hearing builds exhibits from the strongest on-topic evidence,
                  each attached to exact quoted passages from the retrieved text — and an exhibit is only presented if
                  the guard can find its quote in the source.
                </p>
              </div>
            </section>

            <section className="method-section" id="method-5">
              <span>FIG 06</span>
              <h2>The scorecard — 14 weighted dimensions</h2>
              <div>
                <p>
                  Each dimension is scored from 0 to 100 with a written rationale, a confidence level and the
                  evidence it relies on. Scores are weighted by importance and averaged into a raw score. Weights sum
                  to {TOTAL_WEIGHT} percentage points, and every dimension is oriented so a higher score is better
                  for the venture.
                </p>
                <div className="method-table-wrap">
                  <table className="pricing-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>DIMENSION</th>
                        <th>WEIGHT</th>
                        <th>CAP</th>
                        <th>WHAT IT MEASURES</th>
                      </tr>
                    </thead>
                    <tbody>
                      {DIMENSIONS.map((d, i) => (
                        <tr key={d.key}>
                          <td>{pad2(i + 1)}</td>
                          <td>
                            <strong>{d.name}</strong>
                          </td>
                          <td>{d.weight}%</td>
                          <td>{d.evidenceCap ? <Mark tone="warning">cap {EVIDENCE_CAP}</Mark> : '—'}</td>
                          <td>{d.description}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <section className="method-section" id="method-6">
              <span>FIG 07</span>
              <h2>The hearing</h2>
              <div>
                <p>
                  The prosecution makes the strongest evidence-backed case for killing or pivoting the idea; the
                  defense makes the strongest evidence-backed case for building it. Both deliver opening statements,
                  then cross-examination runs for as many rounds as the plan allows — each side answering the
                  other&rsquo;s major point, citing sources for every new factual claim.
                </p>
                <p>
                  With the rules engine the arguments are assembled from the scorecard and exhibits with quoted
                  evidence; with an LLM they are written by the model and then held to exactly the same citation
                  rules.
                </p>
              </div>
            </section>

            <section className="method-section" id="method-7">
              <span>FIG 08</span>
              <h2>The citation-faithfulness guard</h2>
              <div>
                <p>
                  Before anything reaches you, the guard re-opens every retrieved document and searches for the text
                  each claim cited. A quote is Verified when its normalised text appears in the source; a Fuzzy match
                  is accepted but labelled; otherwise it is Unverified, and a citation to a missing document is
                  Missing source. Unverified citations are never counted as evidence and are listed with the closest
                  passage the guard found.
                </p>
                <p>
                  Then the cap applies: any dimension that requires external evidence and has zero verified
                  citations is reduced to {EVIDENCE_CAP}/100 — the raw score stays visible, struck through. The guard
                  passes when at least 80% of claims are grounded; below that, confidence is downgraded.
                </p>
              </div>
            </section>

            <section className="method-section" id="method-8">
              <span>FIG 09</span>
              <h2>The ruling</h2>
              <div>
                <p>
                  The final score is the weighted average after the cap. The verdict follows mechanically: BUILD at
                  68.0 and above, PIVOT from 45.0 to 67.9, KILL below 45.0. The ruling lists its reasons with
                  citations, names the kill assumption and cheapest test, states what would change the judge&rsquo;s
                  mind, and lays out a 14-day action plan with success metrics. If a deliberation engine ever
                  proposes a verdict outside the score&rsquo;s band, the deterministic ruling is restored and the
                  report says so.
                </p>
              </div>
            </section>

            <section className="method-section" id="method-9">
              <span>FIG 10</span>
              <h2>The Evidence Envelope</h2>
              <div>
                <p>
                  A sealed report can be exported as an Evidence Envelope: every claim mapped to its source pointer,
                  exact matched quote, verification status and similarity, with each document&rsquo;s SHA-256 content
                  hash and one integrity hash over the whole record. An optional HMAC signature binds it to the
                  deployment, and anyone can re-verify the envelope offline. A share link exposes the same report
                  read-only and can be turned off at any time.
                </p>
              </div>
            </section>

            <section className="method-section" id="method-10">
              <span>FIG 11</span>
              <h2>Sources</h2>
              <div>
                <p>
                  Auditova works with zero optional keys and gets stronger as you add them. The report always lists
                  every source it queried and what happened — including skipped and errored ones.
                </p>
                <div className="method-engines">
                  <article>
                    <span>NO LLM KEY CONFIGURED</span>
                    <h3>Deterministic rules engine</h3>
                    <p>
                      Every stage runs as transparent, testable code over the retrieved evidence. Scores derive from
                      evidence counts and strength; arguments quote real passages from kept documents; the judge
                      writes from the scorecard and exhibit record. Fast, cheap, reproducible — and labelled{' '}
                      <em>Rules engine</em> on every report.
                    </p>
                    <ul>
                      {['Zero marginal cost per hearing', 'Fully offline-testable core', 'Never invents a quote — every ref is copied from retrieved text'].map((t) => (
                        <li key={t}>
                          <Check size={13} aria-hidden /> {t}
                        </li>
                      ))}
                    </ul>
                  </article>
                  <article>
                    <span>LLM KEY CONFIGURED</span>
                    <h3>Model deliberation, same burden of proof</h3>
                    <p>
                      A configured model writes the rationales, opening statements, cross-examination and ruling —
                      but it only ever sees the retrieved dossier, must reference evidence codes, and its output
                      passes through the same guard and cap. Anything it cannot tie to a retrieved quote is marked
                      ungrounded. Reports name the provider and model used.
                    </p>
                    <ul>
                      {['Sharper argumentation and more specific rationales', 'Strict JSON parsing with retry then safe fallback to rules', 'Every citation verified against the source text after generation'].map((t) => (
                        <li key={t}>
                          <Check size={13} aria-hidden /> {t}
                        </li>
                      ))}
                    </ul>
                  </article>
                </div>
                <div className="method-table-wrap">
                  <table className="source-table">
                    <thead>
                      <tr>
                        <th>SOURCE</th>
                        <th>CATEGORY</th>
                        <th>ACCESS</th>
                        <th>WHAT IT IS USED FOR</th>
                      </tr>
                    </thead>
                    <tbody>
                      {KEYLESS_SOURCES.map(([source, category, access, use]) => (
                        <tr key={source}>
                          <td>
                            <strong>{source}</strong>
                          </td>
                          <td>{category}</td>
                          <td>
                            <Mark tone={access.startsWith('Keyless') ? 'support' : 'warning'}>{access}</Mark>
                          </td>
                          <td>{use}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>

            <section className="method-section method-limits" id="method-11">
              <span>FIG 12</span>
              <h2>Honest limits</h2>
              <div>
                <div className="method-limits-grid">
                  {LIMITS.map((item) => (
                    <article key={item.t}>
                      <strong>{item.t}</strong>
                      <p>{item.d}</p>
                    </article>
                  ))}
                </div>
                <div className="method-cta">
                  <Link href="/sample" className="button">
                    Read the sample docket <ArrowRight size={15} aria-hidden />
                  </Link>
                  <Link href="/signup" className="button button-secondary">
                    Put your idea on the stand <ArrowRight size={15} aria-hidden />
                  </Link>
                </div>
              </div>
            </section>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
