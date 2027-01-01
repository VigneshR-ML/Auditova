import Link from 'next/link';
import {
  ArrowRight,
  BookOpen,
  Check,
  Database,
  FileJson,
  Gavel,
  KeyRound,
  ListChecks,
  Radar,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Swords,
} from 'lucide-react';
import type { Metadata } from 'next';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { DIMENSIONS, EVIDENCE_CAP, TOTAL_WEIGHT, WEIGHTS_VERSION } from '@/lib/courtroom/scoring';

export const metadata: Metadata = {
  title: 'How it works',
  description:
    'The Auditova method: live evidence gathering, relevance filtering, 14 weighted dimensions, adversarial debate, a citation-faithfulness guard with a 30-point evidence cap, and a verifiable Evidence Envelope.',
};

const SOURCES = [
  {
    group: 'Always available (no key needed)',
    tone: 'forest',
    items: [
      { name: 'Hacker News (Algolia)', use: 'Founder and practitioner complaints, Show HN launches, “Ask HN” demand threads.' },
      { name: 'GitHub', use: 'Open-source competitors, adjacent tools and issue threads that show real workflows.' },
      { name: 'Wikipedia', use: 'Market background and definitional context for the category.' },
      { name: 'arXiv', use: 'Research signals for technical or scientific ideas.' },
      { name: 'Product Hunt', use: 'Launch history and positioning of direct competitors.' },
      { name: 'Your submitted links', use: 'Landing pages, decks, demos or repos you attach to the filing, fetched safely.' },
    ],
  },
  {
    group: 'Upgrades when the deployment has keys',
    tone: 'brass',
    items: [
      { name: 'Exa · Tavily · Brave · Serper', use: 'Open-web search for pricing pages, reviews, market reports and competitor sites. One provider is used, in that preference order.' },
      { name: 'Reddit (OAuth)', use: 'Subreddit and thread search for unfiltered customer pain. Reddit’s API requires credentials; without them the source is reported as skipped.' },
      { name: 'LLM providers', use: 'OpenAI, Anthropic, Google, OpenRouter, Groq or Ollama. Used for deliberation and writing — never for inventing evidence.' },
      { name: 'Paddle Billing · Resend · Google OAuth', use: 'Paid plans, transactional email and “Continue with Google” sign-in.' },
    ],
  },
];

export default function HowItWorksPage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        {/* Hero */}
        <section className="container-page pb-10 pt-14 sm:pt-20">
          <div className="max-w-3xl">
            <p className="docket text-brass-dark">The method</p>
            <h1 className="mt-3 text-[2.4rem] leading-[1.02] sm:text-[3.3rem]">How the court reaches a verdict.</h1>
            <p className="mt-5 text-[17px] leading-relaxed text-ink-soft">
              Auditova is a pipeline with a burden of proof, not a chatbot with an opinion. Every stage leaves a record:
              what was searched, what was kept, what each argument quoted, whether the quote was found in the source,
              and how the final number was calculated. This page explains each stage, including where it stops.
            </p>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href="/sample" className="btn btn-primary">
                <BookOpen className="h-4 w-4" aria-hidden /> See a sealed example
              </Link>
              <Link href="/signup" className="btn btn-outline">
                File an idea — free <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>
          </div>
        </section>

        {/* The stages */}
        <section className="container-page space-y-4 pb-6">
          {[
            {
              n: '01',
              icon: Radar,
              title: 'Intake — reading the filing',
              body: [
                'The hearing parses your case into a structured intake: the problem, the paying customer, the offer, the wedge, the business model, up to five hypotheses the idea depends on, and the single riskiest assumption.',
                'From that it plans searches in buyer language — not your brand name. It strips generic adjectives, searches for what customers complain about and what they already pay for, and gives each query a target source (communities, open web, builders).',
              ],
            },
            {
              n: '02',
              icon: Database,
              title: 'Evidence gathering — live, source by source',
              body: [
                'Each source adapter runs independently and reports back honestly: ok, empty, skipped (not configured or over budget) or error (with the reason). Nothing is silently dropped.',
                'Keyless public sources always run. Web search, Reddit and LLM deliberation switch on only when the deployment has their keys. Every retrieved document is stored with its URL, author, date, retrieval time and a SHA-256 hash of the text as retrieved.',
              ],
            },
            {
              n: '03',
              icon: ListChecks,
              title: 'Relevance filtering — cutting the noise',
              body: [
                'A public search returns plenty of off-topic noise. Every document is scored against the case’s own keywords with a transparent weighted rubric: core keywords in the title count most, then distinct core terms in the body, then modifiers, with a penalty for comment threads that only mention the idea in passing. Documents below the threshold are discarded before evidence codes are assigned, so exhibit numbering reflects what was actually kept.',
                'Your own submitted links are always kept. This step is why the dossier is small enough to read and why unrelated “AI” or “startup” search hits do not inflate the score.',
              ],
            },
            {
              n: '04',
              icon: Scale,
              title: 'Exhibits — the evidence, organised',
              body: [
                'Kept documents are classified into pain points, demand signals, pricing signals, competitors, market signals and risk signals. The hearing builds exhibits from the strongest on-topic evidence, each attached to exact quoted passages from the retrieved text.',
                'An exhibit is only presented to the court if the guard can find its quote in the source. Strength reflects how much cited evidence stands behind it — strong, moderate or weak.',
              ],
            },
            {
              n: '05',
              icon: ListChecks,
              title: 'Scorecard — 14 weighted dimensions',
              body: [
                'Each dimension is scored from 0 to 100 with a written rationale, a confidence level and the evidence it relies on. Scores are weighted by importance and averaged into a raw score. Dimensions marked “external evidence required” are subject to the 30-point cap after the guard runs.',
              ],
            },
            {
              n: '06',
              icon: Swords,
              title: 'Adversarial hearing — prosecution vs defense',
              body: [
                'The prosecution makes the strongest evidence-backed case for killing or pivoting the idea; the defense makes the strongest evidence-backed case for building it. Both deliver opening statements.',
                'Cross-examination then runs for as many rounds as your plan allows: each side answers the other’s major point, citing sources for every new factual claim. With the rules engine the arguments are assembled from the scorecard and exhibits with quoted evidence; with an LLM they are written by the model and then held to the same citation rules.',
              ],
            },
            {
              n: '07',
              icon: ShieldCheck,
              title: 'Citation-faithfulness guard — the burden of proof',
              body: [
                'Before anything reaches you, the guard re-opens every retrieved document and searches for the text each claim cited. A quote is Verified when its normalised text appears in the source. It is a Fuzzy match when at least 90% of its tokens (95% for short quotes) align with a contiguous passage — accepted, but labelled. Otherwise it is Unverified. A citation to a document not in the dossier is Missing source.',
                'A claim is grounded only when it has at least one citation and every citation checks out. Unverified citations are not counted as evidence and are listed for you with the closest passage the guard found. The guard “passes” when at least 80% of claims are grounded; below that, confidence is downgraded.',
                'Then the cap applies: any dimension that requires external evidence and has zero verified citations is reduced to 30/100. The raw score stays visible, struck through.',
              ],
            },
            {
              n: '08',
              icon: Gavel,
              title: 'Ruling — verdict, test plan and dissent',
              body: [
                'The final score is the weighted average after the cap. The verdict follows mechanically: BUILD at 68.0 and above, PIVOT from 45.0 to 67.9, KILL below 45.0.',
                'The ruling explains the verdict, lists its reasons with citations, names the kill assumption and cheapest test, states what would change the judge’s mind, and lays out a 14-day action plan with success metrics (plus pivot options where relevant). If a deliberation engine ever proposes a verdict outside the score’s band, the deterministic ruling is restored and the report says so.',
              ],
            },
            {
              n: '09',
              icon: FileJson,
              title: 'Sealing — the Evidence Envelope',
              body: [
                'A sealed report can be exported as an Evidence Envelope: every claim (dimension, exhibit, argument, judge reason) mapped to its source pointer, exact matched quote, verification status and similarity, with each document’s SHA-256 content hash and one integrity hash over the whole record. An optional HMAC signature binds it to the deployment.',
                'Anyone can re-verify the envelope offline with the bundled script. Alter one character of a claim or hash and the integrity check fails. A share link exposes the same report read-only on the web, and can be turned off at any time.',
              ],
            },
          ].map((stage) => (
            <article key={stage.n} className="card grid gap-5 p-6 sm:grid-cols-[64px_1fr] sm:p-8">
              <div>
                <span className="mono text-sm font-semibold text-brass-dark">{stage.n}</span>
                <span className="mt-3 flex h-10 w-10 items-center justify-center rounded-full bg-ink/[0.05] text-ink">
                  <stage.icon className="h-4.5 w-4.5" aria-hidden />
                </span>
              </div>
              <div>
                <h2 className="font-display text-[1.45rem] leading-snug sm:text-[1.65rem]">{stage.title}</h2>
                {stage.body.map((p, i) => (
                  <p key={i} className="mt-3 text-[15px] leading-relaxed text-ink-soft">
                    {p}
                  </p>
                ))}
              </div>
            </article>
          ))}
        </section>

        {/* The rubric */}
        <section className="container-page mt-14">
          <div className="max-w-2xl">
            <p className="docket text-brass-dark">The rubric · {WEIGHTS_VERSION}</p>
            <h2 className="mt-2 text-[1.9rem] leading-tight sm:text-[2.4rem]">The 14 dimensions and their weights.</h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ink-soft">
              Weights sum to {TOTAL_WEIGHT} percentage points. Every dimension is oriented so that a higher score is
              better for the venture — including dimensions that measure friction or risk. Dimensions marked “cap”
              require external evidence: with zero verified citations they cannot score above {EVIDENCE_CAP}.
            </p>
          </div>

          <div className="card mt-6 overflow-x-auto">
            <table className="w-full min-w-[680px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-rule bg-parchment/60">
                  <th scope="col" className="docket-sm px-5 py-3 font-semibold text-ink-muted">#</th>
                  <th scope="col" className="docket-sm px-5 py-3 font-semibold text-ink-muted">Dimension</th>
                  <th scope="col" className="docket-sm px-5 py-3 text-right font-semibold text-ink-muted">Weight</th>
                  <th scope="col" className="docket-sm px-5 py-3 font-semibold text-ink-muted">Cap</th>
                  <th scope="col" className="docket-sm px-5 py-3 font-semibold text-ink-muted">What it measures</th>
                </tr>
              </thead>
              <tbody>
                {DIMENSIONS.map((d, i) => (
                  <tr key={d.key} className="border-b border-rule align-top last:border-b-0">
                    <td className="mono px-5 py-3.5 text-xs text-ink-muted">{String(i + 1).padStart(2, '0')}</td>
                    <td className="px-5 py-3.5 font-semibold text-ink">{d.name}</td>
                    <td className="mono px-5 py-3.5 text-right font-semibold text-ink">{d.weight}%</td>
                    <td className="px-5 py-3.5">
                      {d.evidenceCap ? (
                        <span className="pill border-oxblood/25 bg-oxblood/[0.05] text-[11px] text-oxblood">cap 30</span>
                      ) : (
                        <span className="text-xs text-ink-muted">—</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-[13px] leading-relaxed text-ink-soft">{d.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Sources */}
        <section className="container-page mt-14">
          <div className="max-w-2xl">
            <p className="docket text-brass-dark">Sources</p>
            <h2 className="mt-2 text-[1.9rem] leading-tight sm:text-[2.4rem]">Where the evidence comes from.</h2>
            <p className="mt-4 text-[15px] leading-relaxed text-ink-soft">
              Auditova works with zero optional keys and gets stronger as you add them. The report always lists every
              source it queried and what happened — including skipped and errored ones.
            </p>
          </div>

          <div className="mt-6 grid gap-4 lg:grid-cols-2">
            {SOURCES.map((group) => (
              <div key={group.group} className="card p-6">
                <p className={`docket ${group.tone === 'forest' ? 'text-forest' : 'text-brass-dark'}`}>{group.group}</p>
                <ul className="mt-4 space-y-3.5">
                  {group.items.map((s) => (
                    <li key={s.name} className="border-t border-rule pt-3.5 first:border-t-0 first:pt-0">
                      <p className="text-sm font-semibold text-ink">{s.name}</p>
                      <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">{s.use}</p>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        {/* Engines */}
        <section className="container-page mt-14">
          <div className="card overflow-hidden">
            <div className="grid lg:grid-cols-2">
              <div className="border-b border-rule p-6 sm:p-8 lg:border-b-0 lg:border-r">
                <p className="docket text-forest">No LLM key configured</p>
                <h3 className="mt-2 font-display text-[1.5rem] leading-snug">Deterministic rules engine</h3>
                <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
                  Every stage runs as transparent, testable code over the retrieved evidence. Scores are derived from
                  evidence counts and strength; arguments quote real passages from kept documents; the judge writes
                  from the scorecard and exhibit record. It is fast, cheap, reproducible and honest about being
                  rules-based — reports are labelled <span className="mono text-xs">Rules engine</span>.
                </p>
                <ul className="mt-4 space-y-2 text-sm text-ink-soft">
                  {['Zero marginal cost per hearing', 'Fully offline-testable core', 'Never invents a quote — every ref is copied from retrieved text'].map((t) => (
                    <li key={t} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-forest" aria-hidden /> {t}
                    </li>
                  ))}
                </ul>
              </div>
              <div className="p-6 sm:p-8">
                <p className="docket text-brass-dark">LLM key configured</p>
                <h3 className="mt-2 font-display text-[1.5rem] leading-snug">Model deliberation, same burden of proof</h3>
                <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
                  A configured model writes the intake, rationales, opening statements, cross-examination, judge ruling
                  and summary — but it only ever sees the retrieved dossier, must reference evidence codes, and its
                  output passes through the same guard and cap. Anything it cannot tie to a retrieved quote is marked
                  ungrounded. Reports name the provider and model used.
                </p>
                <ul className="mt-4 space-y-2 text-sm text-ink-soft">
                  {['Sharper argumentation and more specific rationales', 'Strict JSON parsing with retry then safe fallback to rules', 'Every citation verified against the source text after generation'].map((t) => (
                    <li key={t} className="flex items-start gap-2">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-brass-dark" aria-hidden /> {t}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        </section>

        {/* Honest limits */}
        <section className="container-page mt-14">
          <div className="rounded-[6px] border border-ink/10 bg-court p-6 text-parchment sm:p-10">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 text-brass-light" aria-hidden />
              <p className="docket text-brass-light">What this method cannot do</p>
            </div>
            <h2 className="mt-2 max-w-2xl font-display text-[1.8rem] leading-tight text-parchment sm:text-[2.2rem]">
              An honest hearing has honest limits. These are always printed in the report.
            </h2>
            <div className="mt-7 grid gap-x-10 gap-y-5 text-sm leading-relaxed text-parchment/70 sm:grid-cols-2">
              {[
                {
                  t: 'Public evidence is not the whole market',
                  d: 'Private data, your customer conversations and proprietary research never appear in public sources. A thin public record may understate a real opportunity — which is why the report separates “no evidence found” from “evidence of absence”.',
                },
                {
                  t: 'Search coverage depends on the sources',
                  d: 'Without a web-search key, retrieval is limited to keyless public APIs and your own links. A hearing can only cite what it could actually reach.',
                },
                {
                  t: 'The score is a rubric, not a prophecy',
                  d: 'Weights are a judgement about what matters for early-stage ventures. Use the scorecard as a structured argument to interrogate, not as an expected-return calculation.',
                },
                {
                  t: 'Snapshots age',
                  d: 'A sealed report reflects what was retrievable at the moment it ran, with hashes to prove it. Markets, competitors and prices move; re-run the hearing when the facts change.',
                },
              ].map((item) => (
                <div key={item.t}>
                  <p className="font-display text-[1.1rem] font-semibold text-parchment">{item.t}</p>
                  <p className="mt-1.5">{item.d}</p>
                </div>
              ))}
            </div>
            <div className="mt-8 flex flex-wrap gap-3 border-t border-parchment/12 pt-7">
              <Link href="/sample" className="btn btn-lg bg-parchment text-ink hover:bg-white">
                <BookOpen className="h-4 w-4" aria-hidden /> Read the sample docket
              </Link>
              <Link href="/signup" className="btn btn-outline-light btn-lg">
                <KeyRound className="h-4 w-4" aria-hidden /> Put your idea on the stand
              </Link>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
