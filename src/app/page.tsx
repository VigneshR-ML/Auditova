import Link from 'next/link';
import {
  ArrowRight,
  BadgeCheck,
  BookOpen,
  Brain,
  ChevronDown,
  CircleDollarSign,
  Database,
  FileJson,
  FileSearch,
  Gavel,
  Layers,
  ListChecks,
  Lock,
  MessagesSquare,
  Radar,
  Scale,
  ShieldCheck,
  Swords,
  Target,
  TriangleAlert,
  Users,
} from 'lucide-react';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { VerdictBadge, VERDICT_UI } from '@/components/VerdictBadge';
import { PLANS, PLAN_ORDER, formatPrice } from '@/lib/plans';

const STEPS = [
  {
    n: '01',
    icon: FileSearch,
    title: 'The filing',
    body: 'Describe the idea, who pays, how it makes money and any links you already have. The court turns the filing into testable hypotheses and names the riskiest assumption.',
  },
  {
    n: '02',
    icon: Radar,
    title: 'Evidence gathering',
    body: 'Live searches run across Hacker News, GitHub, Wikipedia, arXiv and Product Hunt — plus your submitted links and, when configured, web search and Reddit. Off-topic noise is pruned and every kept document is hashed.',
  },
  {
    n: '03',
    icon: ListChecks,
    title: 'The 14-dimension scorecard',
    body: 'Each dimension is scored 0–100, weighted and averaged: pain, demand, market, pricing, competition, moat, distribution, feasibility and more. Every score shows its rationale and its quotes.',
  },
  {
    n: '04',
    icon: Swords,
    title: 'The adversarial hearing',
    body: 'Prosecution and defense deliver opening statements and then cross-examine each other’s strongest points. Every argument must quote a retrieved source or be marked ungrounded.',
  },
  {
    n: '05',
    icon: ShieldCheck,
    title: 'Citation guard & ruling',
    body: 'Before the verdict is sealed, every quote is re-checked against its source. Dimensions without a verified external citation are capped at 30/100 — then the judge rules BUILD, PIVOT or KILL with a test plan.',
  },
];

const PILLARS = [
  {
    icon: BadgeCheck,
    title: 'Every claim carries its receipt',
    body: 'Dimensions, exhibits, debate arguments and judge reasons each show the exact quoted passage, the source URL and whether the guard verified the quote or flagged it.',
    tag: 'Grounded or flagged — never in between',
  },
  {
    icon: ShieldCheck,
    title: 'The citation-faithfulness guard',
    body: 'A confident model can invent a quote. The guard re-opens the retrieved text and checks each quote against the source. A dimension that needs external evidence and has no verified citation is capped at 30/100 — the struck-through raw score stays visible.',
    tag: 'Unsupported claims cannot buy a GOOD verdict',
  },
  {
    icon: Swords,
    title: 'A real adversarial hearing',
    body: 'One voice flatters any idea. Auditova stages a prosecution and a defense, then runs cross-examination rounds where each side must answer the other’s strongest evidence-backed point.',
    tag: 'Opening statements + 1–3 cross-exam rounds',
  },
  {
    icon: FileJson,
    title: 'Verifiable evidence, not just prose',
    body: 'Reports export as an Evidence Envelope: every claim mapped to its exact source pointer and matched quote, with SHA-256 content hashes and one integrity hash sealing the whole record. Tampering is detectable offline.',
    tag: 'auditova.evidence-envelope/v1 · Pro & Ultra',
  },
];

const FAQS = [
  {
    q: 'Is an Auditova verdict investment, legal or financial advice?',
    a: 'No. An Auditova report is decision support built from public evidence. It is designed to show you what the public record does and does not support, so you can decide what to test next — not to tell you whether to invest, raise or incorporate.',
  },
  {
    q: 'What happens when the public evidence is thin?',
    a: 'The report says so. Dimensions that depend on external evidence and have no verified citation are capped at 30/100, exhibits are only shown when grounded, and the limitations section lists exactly which sources ran, returned nothing, were skipped or errored. A low score from thin evidence is not proof an idea is bad — it is an honest “the public record does not support this yet”.',
  },
  {
    q: 'Does Auditova need API keys to work?',
    a: 'No. The hearing runs end to end with a deterministic rules engine and keyless public sources (Hacker News, GitHub, Wikipedia, arXiv, Product Hunt). Adding an LLM key upgrades the analysis to model-written deliberation. Adding a web-search key (Exa, Tavily, Brave or Serper), Reddit credentials or Paddle/Resend keys upgrades retrieval, billing and email. The report always states which engine produced it.',
  },
  {
    q: 'How current is the evidence?',
    a: 'Evidence is fetched live while the hearing runs. Each document records when it was retrieved and a SHA-256 hash of the text as retrieved, so you can see exactly what the court saw at that moment. Live sources change; a report is a sealed snapshot, not a standing feed.',
  },
  {
    q: 'Can I keep my idea private?',
    a: 'Yes. Cases, hearings and reports are private to your account by default. Nothing is published unless you explicitly create a read-only share link (Pro and Ultra), and you can turn a share link off at any time. Demo mode exists for the seeded sample docket only.',
  },
  {
    q: 'What is the Evidence Envelope, exactly?',
    a: 'It is a JSON (or CSV) export that binds every substantive claim to a source pointer and quote, includes a content hash for each retrieved document, and seals the manifest with an integrity hash (optionally HMAC-signed). A bundled verification script lets anyone check the seal after export, and you can read the format notes in the docs.',
  },
];

export default function HomePage() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        {/* ── Hero ─────────────────────────────────────────────────────────── */}
        <section className="relative overflow-hidden">
          <div className="container-page grid gap-12 pb-16 pt-14 sm:pt-20 lg:grid-cols-[1.08fr_0.92fr] lg:items-center lg:gap-14 lg:pb-24">
            <div className="animate-rise">
              <p className="docket flex items-center gap-2 text-brass-dark">
                <Scale className="h-3.5 w-3.5" aria-hidden />
                The evidence courtroom for startup ideas
              </p>
              <h1 className="mt-5 text-[2.6rem] leading-[0.98] tracking-[-0.025em] sm:text-[3.6rem] lg:text-[4.15rem]">
                Put your idea
                <br />
                on the <em className="relative inline-block not-italic">
                  <span className="relative z-10 font-light italic">stand.</span>
                  <span aria-hidden className="absolute inset-x-0 bottom-[0.08em] -z-0 h-[0.18em] -rotate-1 bg-brass/35" />
                </em>
              </h1>
              <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-ink-soft sm:text-[18px]">
                Auditova gathers live public evidence, scores your startup idea on 14 weighted dimensions, runs an
                adversarial hearing — then hands down a cited <strong className="font-semibold text-ink">BUILD</strong>,{' '}
                <strong className="font-semibold text-ink">PIVOT</strong> or{' '}
                <strong className="font-semibold text-ink">KILL</strong> verdict. Every claim cites its source. Every
                citation is checked against that source before the verdict is sealed.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link href="/signup" className="btn btn-primary btn-lg">
                  File an idea — free <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
                <Link href="/sample" className="btn btn-outline btn-lg">
                  <BookOpen className="h-4 w-4" aria-hidden /> Read a sample docket
                </Link>
              </div>

              <ul className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-2.5 text-sm text-ink-muted">
                <li className="flex items-center gap-2">
                  <Users className="h-4 w-4 text-brass-dark" aria-hidden />
                  3 free hearings a month · no card
                </li>
                <li className="flex items-center gap-2">
                  <Lock className="h-4 w-4 text-brass-dark" aria-hidden />
                  Private by default
                </li>
                <li className="flex items-center gap-2">
                  <Database className="h-4 w-4 text-brass-dark" aria-hidden />
                  Works with zero optional API keys
                </li>
              </ul>
            </div>

            {/* Illustrative docket slip */}
            <div className="animate-rise lg:justify-self-end" style={{ animationDelay: '90ms' }}>
              <div className="relative mx-auto max-w-[430px]">
                <div
                  aria-hidden
                  className="absolute -inset-3 -z-10 rotate-[1.6deg] rounded-[8px] border border-rule bg-parchment-light/70"
                />
                <article className="relative overflow-hidden rounded-[5px] bg-court text-parchment shadow-lift">
                  <div
                    aria-hidden
                    className="pointer-events-none absolute inset-0 opacity-25"
                    style={{
                      backgroundImage:
                        'radial-gradient(circle at 92% -8%, #d3b06a 0, transparent 42%), radial-gradient(circle at -4% 108%, #8a1c1c 0, transparent 48%)',
                    }}
                  />
                  <div className="relative p-6 sm:p-7">
                    <div className="flex items-center justify-between gap-3">
                      <span className="docket text-brass-light">Illustrative docket · sample</span>
                      <span className="rounded-full border border-parchment/20 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.12em] text-parchment/70">
                        Hearing v1
                      </span>
                    </div>

                    <p className="docket mt-6 text-parchment/45">In the matter of</p>
                    <h2 className="mt-1.5 font-display text-[1.6rem] font-semibold leading-[1.08] text-parchment">
                      Bookkeeping co-pilot for independent dental clinics
                    </h2>

                    <div className="mt-6 flex items-end justify-between gap-4 border-t border-parchment/15 pt-5">
                      <div className="flex items-center gap-4">
                        <VerdictBadge verdict="PIVOT" variant="stamp" size="md" />
                        <div>
                          <p className="font-display text-4xl font-semibold leading-none text-parchment">51.0</p>
                          <p className="docket-sm mt-1.5 text-parchment/50">Evidence-capped · 45–67.9 band</p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-6 space-y-2.5">
                      {[
                        { label: 'Pain intensity', score: 62, note: 'cited', tone: 'ok' },
                        { label: 'Market size', score: 30, note: 'no source — capped', tone: 'cap' },
                        { label: 'Distribution', score: 58, note: 'cited', tone: 'ok' },
                      ].map((row) => (
                        <div key={row.label} className="rounded-[4px] border border-parchment/12 bg-parchment/[0.05] px-3.5 py-2.5">
                          <div className="flex items-center justify-between gap-3">
                            <span className="text-[13px] font-medium text-parchment/90">{row.label}</span>
                            <span className="mono text-xs font-semibold text-parchment">
                              {row.score}
                              {row.tone === 'cap' && <span className="ml-1.5 text-[10px] font-normal text-parchment/45 line-through">71</span>}
                            </span>
                          </div>
                          <div className="mt-2 h-1 overflow-hidden rounded-full bg-parchment/12">
                            <div
                              className={`h-full rounded-full ${row.tone === 'cap' ? 'bg-oxblood' : 'bg-brass-light'}`}
                              style={{ width: `${row.score}%` }}
                            />
                          </div>
                          <p className={`docket-sm mt-1.5 ${row.tone === 'cap' ? 'text-[#e7a3a3]' : 'text-parchment/45'}`}>{row.note}</p>
                        </div>
                      ))}
                    </div>

                    <p className="mt-6 flex items-center gap-2 text-xs leading-relaxed text-parchment/55">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-brass-light" aria-hidden />
                      Every quote re-checked against its source before sealing. Read the real sample report.
                    </p>
                    <Link
                      href="/sample"
                      className="btn btn-outline-light btn-sm mt-4 w-full"
                    >
                      Open the sample docket <ArrowRight className="h-3.5 w-3.5" aria-hidden />
                    </Link>
                  </div>
                </article>
              </div>
            </div>
          </div>
        </section>

        {/* ── The problem ──────────────────────────────────────────────────── */}
        <section className="border-y border-rule bg-parchment-light/60">
          <div className="container-page py-16 sm:py-20">
            <div className="max-w-2xl">
              <p className="docket text-brass-dark">Why another idea tool</p>
              <h2 className="mt-2 text-[2rem] leading-[1.06] sm:text-[2.6rem]">
                Idea feedback is usually either flattering or invented.
              </h2>
              <p className="mt-4 text-[16px] leading-relaxed text-ink-soft">
                Ask a chatbot to roast your startup and you get plausible prose with no receipts. Ask a market report
                and you get averages that have nothing to do with your wedge. Auditova was built around three rules
                that make a verdict worth arguing with.
              </p>
            </div>

            <div className="mt-10 grid gap-4 md:grid-cols-3">
              {[
                {
                  icon: Brain,
                  title: 'Flattery is cheap',
                  body: 'A single model asked to evaluate your idea tends to agree with the premise. There is no opposing counsel, no burden of proof, and no penalty for being confidently wrong.',
                },
                {
                  icon: TriangleAlert,
                  title: 'A citation that isn’t real is worse than none',
                  body: 'Language models can fabricate a plausible study or quote in an instant. If a verdict rests on a made-up source, it is not evidence — it is decoration.',
                },
                {
                  icon: Target,
                  title: 'A score you can’t falsify is just an opinion',
                  body: '“7/10, great idea” tells you nothing to do on Monday. A useful verdict names the assumption that would kill the idea and the cheapest test to run next.',
                },
              ].map((item) => (
                <article key={item.title} className="card p-6">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-oxblood/[0.07] text-oxblood">
                    <item.icon className="h-4 w-4" aria-hidden />
                  </span>
                  <h3 className="mt-4 font-display text-xl leading-snug">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-ink-soft">{item.body}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ── How it works ─────────────────────────────────────────────────── */}
        <section>
          <div className="container-page py-16 sm:py-24">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-2xl">
                <p className="docket text-brass-dark">How the hearing works</p>
                <h2 className="mt-2 text-[2rem] leading-[1.06] sm:text-[2.6rem]">
                  From a filing to a sealed verdict in five steps.
                </h2>
              </div>
              <Link href="/how-it-works" className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-oxblood hover:underline">
                The full method <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>

            <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {STEPS.map((step) => (
                <li key={step.n} className="card relative flex flex-col p-5">
                  <div className="flex items-center justify-between">
                    <span className="mono text-[11px] font-semibold text-brass-dark">{step.n}</span>
                    <step.icon className="h-4 w-4 text-ink-muted" aria-hidden />
                  </div>
                  <h3 className="mt-5 font-display text-[1.2rem] leading-snug">{step.title}</h3>
                  <p className="mt-2 text-[13px] leading-relaxed text-ink-muted">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* ── Pillars ──────────────────────────────────────────────────────── */}
        <section className="bg-court text-parchment">
          <div className="container-page py-16 sm:py-24">
            <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
              <div>
                <p className="docket text-brass-light">What makes it a courtroom</p>
                <h2 className="mt-2 font-display text-[2rem] leading-[1.06] text-parchment sm:text-[2.6rem]">
                  Every verdict cited.
                  <br />
                  Every citation verified.
                </h2>
                <p className="mt-5 max-w-md text-[15px] leading-relaxed text-parchment/65">
                  Four design choices separate an Auditova report from a wall of confident text. They are the reason a
                  report can be handed to a co-founder, an advisor or an investor and survive a hostile read.
                </p>
                <div className="mt-8 rounded-[5px] border border-parchment/15 bg-parchment/[0.05] p-5">
                  <p className="docket text-brass-light">The 30-point cap</p>
                  <p className="mt-2.5 font-display text-[1.25rem] leading-snug text-parchment">
                    A dimension that needs external evidence — and has none verified — cannot score above 30/100.
                  </p>
                  <p className="mt-2.5 text-sm leading-relaxed text-parchment/60">
                    Not a nudge. A hard ceiling applied after scoring, with the raw score struck through beside it. It
                    is how the scorecard stays honest when the public record is thin.
                  </p>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                {PILLARS.map((p) => (
                  <article key={p.title} className="flex flex-col rounded-[5px] border border-parchment/12 bg-parchment/[0.05] p-5">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brass/20 text-brass-light">
                      <p.icon className="h-4 w-4" aria-hidden />
                    </span>
                    <h3 className="mt-4 font-display text-[1.2rem] leading-snug text-parchment">{p.title}</h3>
                    <p className="mt-2 flex-1 text-[13px] leading-relaxed text-parchment/65">{p.body}</p>
                    <p className="docket-sm mt-4 border-t border-parchment/10 pt-3 text-brass-light">{p.tag}</p>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ── Verdict bands ────────────────────────────────────────────────── */}
        <section className="border-b border-rule">
          <div className="container-page py-16 sm:py-20">
            <div className="max-w-2xl">
              <p className="docket text-brass-dark">The three verdicts</p>
              <h2 className="mt-2 text-[2rem] leading-[1.06] sm:text-[2.6rem]">
                The arithmetic sets the band. The evidence sets the arithmetic.
              </h2>
              <p className="mt-4 text-[16px] leading-relaxed text-ink-soft">
                The final score is a weighted average of 14 dimensions, calculated after the evidence cap. The verdict
                follows mechanically from the band — the judge cannot hand down BUILD on a score of 51, even if the
                prose is optimistic.
              </p>
            </div>

            <div className="mt-10 grid gap-4 md:grid-cols-3">
              {(['BUILD', 'PIVOT', 'KILL'] as const).map((v) => {
                const ui = VERDICT_UI[v];
                const copy = {
                  BUILD: {
                    range: '68.0 – 100',
                    title: 'Proceed.',
                    body: 'The evidence supports building — usually a focused wedge, a paid pilot or the next concrete milestone. The ruling still names the assumptions to watch.',
                  },
                  PIVOT: {
                    range: '45.0 – 67.9',
                    title: 'Change something material.',
                    body: 'The core insight may be real, but the evidence does not support this form, this buyer or this wedge yet. The ruling names the pivots and a 14-day test.',
                  },
                  KILL: {
                    range: '0 – 44.9',
                    title: 'Do not build this as filed.',
                    body: 'The public record does not support the idea in its current form. The ruling states what would have to be true for that to change — and the cheapest way to check.',
                  },
                }[v];
                return (
                  <article key={v} className={`rounded-[5px] border bg-parchment-light p-6 ${ui.border}`}>
                    <div className="flex items-center justify-between gap-3">
                      <VerdictBadge verdict={v} variant="solid" size="md" />
                      <span className="mono text-xs text-ink-muted">{copy.range}</span>
                    </div>
                    <h3 className={`mt-4 font-display text-[1.5rem] leading-snug ${ui.text}`}>{copy.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-ink-soft">{copy.body}</p>
                  </article>
                );
              })}
            </div>
            <p className="mt-4 text-xs text-ink-muted">
              Verdict bands apply to the evidence-capped weighted score. A thin public record pushes scores down — the
              report distinguishes “bad idea” from “not enough evidence yet”.
            </p>
          </div>
        </section>

        {/* ── Engines & sources ────────────────────────────────────────────── */}
        <section>
          <div className="container-page py-16 sm:py-20">
            <div className="grid gap-10 lg:grid-cols-[1fr_1.05fr] lg:items-center lg:gap-14">
              <div>
                <p className="docket text-brass-dark">Under the hood · stated plainly</p>
                <h2 className="mt-2 text-[2rem] leading-[1.06] sm:text-[2.5rem]">
                  It works out of the box. It gets sharper with keys.
                </h2>
                <p className="mt-4 text-[16px] leading-relaxed text-ink-soft">
                  No idea tool is honest if it hides what produced its verdict. Auditova runs end to end on a
                  deterministic rules engine and keyless public sources, so a fresh install is useful before you add a
                  single credential. Configure an LLM or premium search and the reports say which engine wrote them.
                </p>
                <div className="mt-6 flex flex-wrap gap-2.5">
                  <Link href="/how-it-works" className="btn btn-dark">
                    <Layers className="h-4 w-4" aria-hidden /> The full method
                  </Link>
                  <Link href="/sample" className="btn btn-outline">
                    <BookOpen className="h-4 w-4" aria-hidden /> See a sealed sample
                  </Link>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="card p-5">
                  <p className="docket text-forest">Always on · keyless</p>
                  <ul className="mt-3.5 space-y-2.5 text-sm text-ink-soft">
                    {['Hacker News (Algolia)', 'GitHub repositories & issues', 'Wikipedia', 'arXiv preprints', 'Product Hunt launches', 'Your submitted links (SSRF-safe fetch)'].map((s) => (
                      <li key={s} className="flex items-start gap-2">
                        <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-forest" aria-hidden />
                        {s}
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="card p-5">
                  <p className="docket text-brass-dark">Upgrades when configured</p>
                  <ul className="mt-3.5 space-y-2.5 text-sm text-ink-soft">
                    {['Exa, Tavily, Brave or Serper web search', 'Reddit (OAuth) for community pain', 'LLM deliberation (OpenAI, Anthropic, Google, OpenRouter, Groq, Ollama)', 'Paddle Billing for Pro & Ultra', 'Resend for transactional email', 'Google sign-in'].map((s) => (
                      <li key={s} className="flex items-start gap-2">
                        <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-brass" aria-hidden />
                        {s}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Sample band ──────────────────────────────────────────────────── */}
        <section className="border-y border-rule bg-parchment-light/60">
          <div className="container-page py-14 sm:py-16">
            <div className="overflow-hidden rounded-[6px] border border-ink/10 bg-parchment-light shadow-card">
              <div className="grid lg:grid-cols-[1.2fr_0.8fr]">
                <div className="p-7 sm:p-10">
                  <p className="docket text-brass-dark">No sign-up required</p>
                  <h2 className="mt-2 text-[1.8rem] leading-[1.08] sm:text-[2.3rem]">
                    Read a real sealed docket before you file yours.
                  </h2>
                  <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-ink-soft">
                    The sample report is a complete hearing: executive summary, all 14 scored dimensions with their
                    quotes, catalogued exhibits, prosecution and defense briefs, the judge’s ruling and test plan, the
                    citation audit and the evidence dossier with content hashes. Nothing hidden behind email capture.
                  </p>
                  <Link href="/sample" className="btn btn-primary mt-6">
                    Open the sample docket <ArrowRight className="h-4 w-4" aria-hidden />
                  </Link>
                </div>
                <div className="relative flex flex-col justify-center gap-4 border-t border-rule bg-court p-7 text-parchment sm:p-10 lg:border-l lg:border-t-0">
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brass/20 text-brass-light">
                      <MessagesSquare className="h-4 w-4" aria-hidden />
                    </span>
                    <p className="text-sm text-parchment/75">Executive summary &amp; scorecard</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brass/20 text-brass-light">
                      <Swords className="h-4 w-4" aria-hidden />
                    </span>
                    <p className="text-sm text-parchment/75">Opening statements &amp; cross-examination</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brass/20 text-brass-light">
                      <ShieldCheck className="h-4 w-4" aria-hidden />
                    </span>
                    <p className="text-sm text-parchment/75">Citation audit &amp; verified quotes</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brass/20 text-brass-light">
                      <Gavel className="h-4 w-4" aria-hidden />
                    </span>
                    <p className="text-sm text-parchment/75">Ruling, kill assumption &amp; 14-day test plan</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ── Pricing strip ────────────────────────────────────────────────── */}
        <section>
          <div className="container-page py-16 sm:py-20">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
              <div className="max-w-2xl">
                <p className="docket text-brass-dark">Pricing</p>
                <h2 className="mt-2 text-[2rem] leading-[1.06] sm:text-[2.5rem]">Start free. Pay when the idea is worth the depth.</h2>
              </div>
              <Link href="/pricing" className="inline-flex shrink-0 items-center gap-1.5 text-sm font-semibold text-oxblood hover:underline">
                Full comparison <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
            </div>

            <div className="mt-9 grid gap-4 md:grid-cols-3">
              {PLAN_ORDER.map((id) => {
                const plan = PLANS[id];
                const featured = id === 'pro';
                return (
                  <article
                    key={id}
                    className={`relative flex flex-col rounded-[5px] border bg-parchment-light p-6 ${
                      featured ? 'border-oxblood/40 shadow-lift' : 'border-rule shadow-card'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-display text-[1.35rem]">{plan.name}</h3>
                      {featured && (
                        <span className="rounded-full bg-oxblood px-2.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-parchment-light">
                          Most popular
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-sm text-ink-muted">{plan.tagline}</p>
                    <p className="mt-4 flex items-baseline gap-1.5">
                      <span className="font-display text-[2.4rem] font-semibold leading-none">{formatPrice(plan.priceMonthly)}</span>
                      <span className="text-sm text-ink-muted">{plan.priceMonthly === 0 ? 'forever' : '/ month'}</span>
                    </p>
                    <p className="mt-4 border-t border-rule pt-4 text-sm leading-relaxed text-ink-soft">
                      {plan.auditsPerMonth} audits / month · {plan.debateRounds} cross-examination round
                      {plan.debateRounds === 1 ? '' : 's'} · up to {plan.maxEvidence} evidence docs
                      {plan.exports ? ' · exports & share links' : ''}.
                    </p>
                    <div className="mt-5">
                      <Link href={id === 'free' ? '/signup' : '/pricing'} className={`btn w-full ${featured ? 'btn-primary' : 'btn-outline'}`}>
                        {id === 'free' ? 'Start free' : `See ${plan.name} details`}
                      </Link>
                    </div>
                  </article>
                );
              })}
            </div>
            <p className="mt-4 flex items-center gap-1.5 text-xs text-ink-muted">
              <CircleDollarSign className="h-3.5 w-3.5" aria-hidden />
              Prices in USD. Audits reset each billing period; failed or cancelled hearings are refunded automatically.
            </p>
          </div>
        </section>

        {/* ── FAQ ──────────────────────────────────────────────────────────── */}
        <section className="border-t border-rule bg-parchment-light/60">
          <div className="container-narrow py-16 sm:py-20">
            <p className="docket text-brass-dark">Fair questions</p>
            <h2 className="mt-2 text-[2rem] leading-[1.06] sm:text-[2.5rem]">What founders ask before filing.</h2>

            <div className="mt-8 space-y-2.5">
              {FAQS.map((f) => (
                <details key={f.q} className="group card-flat overflow-hidden">
                  <summary className="flex cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left">
                    <span className="font-display text-[1.12rem] font-semibold leading-snug text-ink">{f.q}</span>
                    <ChevronDown className="h-4 w-4 shrink-0 text-ink-muted transition-transform group-open:rotate-180" aria-hidden />
                  </summary>
                  <p className="border-t border-rule px-5 py-4 text-sm leading-relaxed text-ink-soft">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* ── Final CTA ────────────────────────────────────────────────────── */}
        <section className="container-page pb-4 pt-16 sm:pt-20">
          <div className="relative overflow-hidden rounded-[6px] bg-oxblood px-6 py-12 text-parchment-light shadow-lift sm:px-12 sm:py-16">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 opacity-20"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 95% 0%, #f3eee4 0, transparent 34%), radial-gradient(circle at 0% 120%, #16130f 0, transparent 52%)',
              }}
            />
            <div className="relative flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
              <div className="max-w-2xl">
                <p className="docket text-parchment-light/70">The court is waiting</p>
                <h2 className="mt-2 font-display text-[2rem] leading-[1.05] text-parchment-light sm:text-[2.7rem]">
                  Find out what the public record actually says about your idea.
                </h2>
                <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-parchment-light/80">
                  Three free hearings a month. A sealed, cited verdict in minutes. No card, no sales call, and no
                  claim in the report without a source behind it.
                </p>
              </div>
              <div className="flex shrink-0 flex-col gap-3 sm:flex-row lg:flex-col">
                <Link href="/signup" className="btn btn-lg bg-parchment-light text-oxblood hover:bg-white">
                  File an idea — free <ArrowRight className="h-4 w-4" aria-hidden />
                </Link>
                <Link href="/sample" className="btn btn-outline-light btn-lg">
                  <BookOpen className="h-4 w-4" aria-hidden /> Read the sample docket
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </>
  );
}
