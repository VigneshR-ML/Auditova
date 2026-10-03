"use client";

import {
  AlertCircle,
  ArrowRight,
  ArrowUpRight,
  CircleCheck,
  Download,
  ExternalLink,
  FileText,
  LoaderCircle,
  Table2,
  Target,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button, DotMatrix, Mark, VerdictBadge } from "./auditova-ui";
import { Plan, SectionHeading } from "./auditova-public";
import {
  PLANS,
  PLAN_INCLUDED,
  SOURCES,
  type Tone,
  type View,
} from "./auditova-types";

const ILLUSTRATIVE =
  "Illustrative example — figures, confidence scores and citations are placeholders.";

/**
 * Coverage is derived from the verified `SOURCES` registry so a source can
 * never be dropped from the grid without its state being shown.
 */
const COVERAGE = SOURCES.reduce<
  {
    category: string;
    sources: { name: string; tone: Tone; state: string; freshness: string }[];
  }[]
>((groups, [name, category, state, freshness]) => {
  const tone: Tone =
    state === "ENABLED"
      ? "support"
      : state === "UNDER REVIEW"
        ? "warning"
        : "quiet";
  const existing = groups.find((group) => group.category === category);
  const source = { name, tone, state, freshness };
  if (existing) {
    existing.sources.push(source);
  } else {
    groups.push({ category, sources: [source] });
  }
  return groups;
}, []);

const ASSUMPTIONS = [
  {
    assumption: "We found a post describing this problem.",
    requires: "Independent repeats, so the signal is not one person's bad week.",
  },
  {
    assumption: "People complain loudly about it.",
    requires: "A described workaround people already pay time or money to avoid.",
  },
  {
    assumption: "The market is obviously large.",
    requires: "A reachable segment you can name, count and contact this quarter.",
  },
  {
    assumption: "A model agreed the idea is good.",
    requires: "Observed behaviour. Generated agreement is not a data point.",
  },
];

const STEPS = [
  {
    num: "01",
    title: "Intake",
    body: "Structure the claim, name the target segment, and set research depth before any quota is reserved.",
  },
  {
    num: "02",
    title: "Investigate",
    body: "Policy-approved sources are collected inside your budget and freshness limits, and the source plan is published.",
  },
  {
    num: "03",
    title: "Test the evidence",
    body: "Prosecution and defense argue from the same packet. A jury scores each dimension and records dissent.",
  },
  {
    num: "04",
    title: "Decision",
    body: "A judge issues a verdict with reasons, dissent, and the single next experiment most likely to overturn it.",
  },
];

const FEATURES = [
  {
    icon: <FileText size={19} />,
    title: "Immutable reports",
    body: "Every investigation publishes a versioned, citation-audited artifact. Conclusions are never edited silently.",
  },
  {
    icon: <Target size={19} />,
    title: "Validation lab",
    body: "Turn the primary unknown into a bounded experiment with a qualified audience and a pre-set response window.",
  },
  {
    icon: <Table2 size={19} />,
    title: "Comparative analysis",
    body: "Put reports side by side on opportunity, confidence, source coverage and the unknowns that remain open.",
  },
  {
    icon: <Download size={19} />,
    title: "Private exports",
    body: "Download CSV or JSON artifacts bound to the exact report version you reviewed.",
  },
];

const MARKET_MAP: {
  capability: string;
  leaders: string;
  bestPractice: string;
  auditOva: string;
  stage: string;
  tone: Tone;
}[] = [
  {
    capability: "Fast idea decision",
    leaders: "Skoora · ValidatorAI",
    bestPractice: "Turn an unstructured idea into a clear decision a founder can act on.",
    auditOva:
      "Issue a Build, Test, Watch, or Pass verdict with reasons, confidence, and the uncertainty that could overturn it.",
    stage: "CORE MODEL",
    tone: "neutral",
  },
  {
    capability: "Live pain discovery",
    leaders: "PainHunt · SaaSBrowser · Pain Spotter · SaasNiche",
    bestPractice: "Find repeated problems, not just interesting one-off complaints.",
    auditOva:
      "Treat discovery as evidence input, then test repetition, source independence, and paid workarounds before calling it demand.",
    stage: "NEXT BUILD",
    tone: "research",
  },
  {
    capability: "Cited market brief",
    leaders: "DimeADozen",
    bestPractice: "Package market context, alternatives, and sources into a useful decision artifact.",
    auditOva:
      "Show each material claim with its source excerpt, collection date, coverage gap, and contrary evidence instead of a citation count alone.",
    stage: "CORE MODEL",
    tone: "neutral",
  },
  {
    capability: "Audience language",
    leaders: "IdeaApe",
    bestPractice: "Use the words customers use to describe a painful job or workaround.",
    auditOva:
      "Separate customer language from proof of willingness to pay, then preserve both in the case record.",
    stage: "NEXT BUILD",
    tone: "research",
  },
  {
    capability: "Primary validation",
    leaders: "Maze · Great Question",
    bestPractice: "Put a concept in front of the right participants and observe behavior.",
    auditOva:
      "Turn the riskiest unknown into a test-ready hypothesis, audience, method, success threshold, and response window.",
    stage: "NEXT BUILD",
    tone: "research",
  },
  {
    capability: "Continuous learning",
    leaders: "Dovetail · Enterpret",
    bestPractice: "Synthesize feedback over time rather than letting research expire in a slide deck.",
    auditOva:
      "Let new interviews, campaign results, and market signals reopen the case and show exactly what changed the verdict.",
    stage: "FUTURE EXTENSION",
    tone: "quiet",
  },
  {
    capability: "Competitive alternatives",
    leaders: "Klue",
    bestPractice: "Understand existing alternatives, switching friction, and the claims competitors already own.",
    auditOva:
      "Record the viable alternative, its proof, and the missing reason a buyer would choose a new solution.",
    stage: "NEXT BUILD",
    tone: "research",
  },
];

export function LandingPage({ go }: { go: (view: View) => void }) {
  const [waitlistState, setWaitlistState] = useState<
    "idle" | "loading" | "success" | "error"
  >("idle");
  const [waitlistMessage, setWaitlistMessage] = useState("");

  async function joinWaitlist(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const email = String(formData.get("email") ?? "").trim();
    const useCase = String(formData.get("useCase") ?? "").trim();
    const consent = formData.get("consent") === "on";
    const idempotencyKey = crypto.randomUUID();

    setWaitlistState("loading");
    setWaitlistMessage("Submitting your request...");

    try {
      const response = await fetch("/api/public/waitlist", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": idempotencyKey,
        },
        body: JSON.stringify({ email, useCase, consent, source: "landing" }),
      });
      const body = (await response.json().catch(() => null)) as
        | { error?: { message?: string } }
        | null;
      if (!response.ok) {
        throw new Error(
          body?.error?.message ?? "We could not add you to the waitlist.",
        );
      }

      form.reset();
      setWaitlistState("success");
      setWaitlistMessage(
        "You are on the waitlist. We will contact you as beta access expands.",
      );
    } catch (error) {
      setWaitlistState("error");
      setWaitlistMessage(
        error instanceof Error
          ? error.message
          : "We could not add you to the waitlist. Please try again.",
      );
    }
  }

  return (
    <div className="public-page landing-page">
      {/* 1 — Hero */}
      <section className="lp-hero">
        <DotMatrix count={56} className="hero-dots" />
        <div className="pc-shell lp-hero-shell">
          <div className="lp-hero-copy">
              <span className="lp-eyebrow">FIG 01 / The evidence courtroom</span>
              <h1>Put your idea on trial before you put money into it.</h1>
              <p className="lp-lede">
                Auditova investigates public evidence, argues the strongest
                case for and against your opportunity, shows what stays unknown,
                and names the next experiment that could change the verdict.
              </p>
              <div className="lp-hero-actions">
                <Button onClick={() => go("new-case")} icon={<ArrowUpRight size={16} />}>
                  Open a case
                </Button>
                <Button tone="secondary" onClick={() => go("showcase-public")}>
                  How public records work
                </Button>
              </div>
            </div>
            <div className="lp-preview">
              <div className="lp-preview-stack">
                <div className="lp-preview-layers">
                  <div className="lp-stat lp-stat-confidence">
                    <b>58%</b>
                    <span>CONFIDENCE</span>
                    <div className="lp-bar">
                      <i style={{ width: "58%" }} />
                    </div>
                  </div>
                  <div className="lp-stat lp-stat-sources">
                    <b>7</b>
                    <span>INDEPENDENT SOURCES</span>
                  </div>
                  <div className="lp-stat lp-stat-exhibits">
                    <b>31</b>
                    <span>EXHIBITS · 8 CONTRARY</span>
                  </div>
                </div>
                <article
                  className="lp-report"
                  aria-label="Example Auditova report preview"
                >
                  <div className="lp-report-top">
                    <span>CASE PC-0217</span>
                    <VerdictBadge verdict="TEST" small />
                  </div>
                  <h3>AI invoice collection for small agencies</h3>
                  <div className="lp-report-metrics">
                    <div>
                      <b>72</b>
                      <span>OPPORTUNITY</span>
                    </div>
                    <div>
                      <b>58%</b>
                      <span>CONFIDENCE</span>
                    </div>
                    <div>
                      <b>31</b>
                      <span>EXHIBITS</span>
                    </div>
                    <div>
                      <b>17</b>
                      <span>INDEPENDENT</span>
                    </div>
                  </div>
                  <ul className="lp-report-claims">
                    <li>
                      <span className="lp-code lp-code-support">A-012</span>
                      <p>
                        Manual follow-up queues persist outside accounting
                        workflows. Supported by 4 assertions.
                      </p>
                    </li>
                    <li>
                      <span className="lp-code lp-code-against">A-021</span>
                      <p>
                        Reminder automation already ships inside established
                        accounting platforms.
                      </p>
                    </li>
                    <li>
                      <span className="lp-code lp-code-quiet">A-027</span>
                      <p>
                        Willingness to pay a dedicated product remains an
                        explicit unknown, not a soft negative.
                      </p>
                    </li>
                  </ul>
                  <div className="lp-report-foot">
                    <span>REPORT V3</span>
                    <span>COLLECTED 27 SEP 2026</span>
                    <Mark tone="warning">PARTIAL COVERAGE</Mark>
                  </div>
                </article>
              </div>
              <p className="lp-illustrative">{ILLUSTRATIVE}</p>
            </div>
          </div>
      </section>

      {/* 2 — An idea is not evidence */}
      <section className="lp-section">
        <div className="pc-shell">
          <SectionHeading
            className="lp-heading"
            figure="FIG 02"
            label="The question"
            title={
              <>
                An idea is <em>not</em> evidence.
              </>
            }
          >
            <p className="lp-note">FOUR CLAIMS THAT FAIL IN THE SAME WAY</p>
          </SectionHeading>
          <div className="lp-assume-grid">
            {ASSUMPTIONS.map((item) => (
              <article className="lp-card lp-assume" key={item.assumption}>
                <span className="lp-assume-tag">ASSUMPTION</span>
                <h3>{item.assumption}</h3>
                <div className="lp-assume-rule" aria-hidden="true" />
                <span className="lp-assume-tag lp-assume-tag-evidence">
                  WHAT EVIDENCE ACTUALLY REQUIRES
                </span>
                <p className="lp-card-body">{item.requires}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 3 — From claim to decision */}
      <section className="lp-section">
        <div className="pc-shell">
          <SectionHeading
            className="lp-heading"
            figure="FIG 03"
            label="Proceedings"
            title="From claim to decision."
          >
            <p className="lp-note">FOUR STAGES / PUBLISHED AS THEY HAPPEN</p>
          </SectionHeading>
          <ol className="lp-process">
            {STEPS.map((step) => (
              <li className="lp-card lp-process-card" key={step.num}>
                <span className="lp-process-num">{step.num}</span>
                <h3>{step.title}</h3>
                <p>{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* 4 — Every material claim points back to a source */}
      <section className="lp-section">
        <div className="pc-shell">
          <div className="lp-citation-wrap">
            <div>
              <SectionHeading
                className="lp-heading"
                figure="FIG 04"
                label="Evidence, not impression"
                title="Every material claim points back to a source."
              >
                <p className="lp-note">CITATION AUDIT / RUNS BEFORE PUBLICATION</p>
              </SectionHeading>
              <p className="lp-lede">
                Evidence carries provenance, freshness, quality, independence
                and a stated relationship to each assertion. Copies of the same
                statement are collapsed and counted once. Publication fails when
                a cited evidence ID does not exist, does not belong to the case,
                or is not policy-compatible.
              </p>
            </div>
            <div className="lp-citation-stack">
              <div className="lp-citation-back" aria-hidden="true" />
              <article
                className="lp-citation"
                aria-label="Example citation report preview"
              >
                <div className="lp-citation-top">
                  <span>CITATION REPORT</span>
                  <Mark tone="research">4 CITATIONS</Mark>
                </div>
                <div className="lp-citation-row">
                  <div className="lp-citation-assert">
                    <b>A-012</b>
                    <span>Manual follow-up persists outside accounting tools</span>
                  </div>
                  <p>
                    Backed by E-031 and E-019. Two independent sources, both
                    classified as workaround or direct pain.
                  </p>
                  <div className="lp-codes" style={{ marginTop: 10 }}>
                    <span className="lp-code lp-code-support">E-031</span>
                    <span className="lp-code lp-code-support">E-019</span>
                  </div>
                </div>
                <div className="lp-citation-row">
                  <div className="lp-citation-assert">
                    <b>A-021</b>
                    <span>Reminder automation already exists</span>
                  </div>
                  <p>
                    Contradicted by E-044. Recorded as a live objection to
                    A-012 rather than dropped from the packet.
                  </p>
                  <div className="lp-codes" style={{ marginTop: 10 }}>
                    <span className="lp-code lp-code-against">E-044</span>
                  </div>
                </div>
                <div className="lp-citation-row">
                  <div className="lp-citation-assert">
                    <b>A-027</b>
                    <span>Willingness to pay a dedicated product</span>
                  </div>
                  <p>
                    No permitted evidence class supports this. Held open as an
                    explicit unknown.
                  </p>
                  <div className="lp-codes" style={{ marginTop: 10 }}>
                    <span className="lp-code lp-code-quiet">UNKNOWN</span>
                  </div>
                </div>
                <div className="lp-citation-foot">
                  3 OF 3 ASSERTIONS RESOLVED OR DECLARED · 0 ORPHAN CITATIONS
                </div>
              </article>
              <p className="lp-illustrative">{ILLUSTRATIVE}</p>
            </div>
          </div>
        </div>
      </section>

      {/* 5 — Contradiction mode */}
      <section className="lp-section">
        <div className="pc-shell">
          <SectionHeading
            className="lp-heading"
            figure="FIG 05"
            label="Contradiction mode"
            title="Auditova actively tries to prove you wrong."
          >
            <p className="lp-note">ONE PACKET · TWO OPPOSING CASES</p>
          </SectionHeading>
          <div className="lp-debate">
            <article className="lp-debate-card lp-debate-defense">
              <span className="lp-debate-role">Defense / case for</span>
              <h3>Manual chasing is an expensive, uncomfortable workflow.</h3>
              <p>
                Independent agency owners describe the hours and the
                relationship cost of following up unpaid invoices, and keep
                workarounds running beside their accounting tools.
              </p>
              <div className="lp-debate-evidence">
                <span>EVIDENCE RELIED ON</span>
                <div className="lp-codes">
                  <span className="lp-code lp-code-support">E-031</span>
                  <span className="lp-code lp-code-support">E-019</span>
                  <span className="lp-code lp-code-support">E-024</span>
                </div>
              </div>
              <div className="lp-debate-strength">
                STRENGTH: WORKAROUND + DIRECT PAIN, 2 INDEPENDENT SOURCES
              </div>
            </article>
            <div className="lp-debate-axis" aria-hidden="true">
              <span>VS</span>
            </div>
            <article className="lp-debate-card lp-debate-prosecution">
              <span className="lp-debate-role">Prosecution / case against</span>
              <h3>Existing tools may already solve the automation layer.</h3>
              <p>
                Most accounting products already send reminders on schedule.
                Customer-specific judgment, not the reminder, is the harder
                problem — and it is the part a buyer may not pay twice for.
              </p>
              <div className="lp-debate-evidence">
                <span>EVIDENCE RELIED ON</span>
                <div className="lp-codes">
                  <span className="lp-code lp-code-against">E-044</span>
                  <span className="lp-code lp-code-against">E-051</span>
                  <span className="lp-code lp-code-against">E-058</span>
                </div>
              </div>
              <div className="lp-debate-strength">
                STRENGTH: CONTRARY, HIGH-QUALITY, UNRESOLVED AT PUBLICATION
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* 6 — The report is the beginning of the case */}
      <section className="lp-section">
        <div className="pc-shell">
          <SectionHeading
            className="lp-heading"
            figure="FIG 06"
            label="After the verdict"
            title="The report is the beginning of the case."
          >
            <p className="lp-note">WHAT THE REPORT UNLOCKS</p>
          </SectionHeading>
          <div className="lp-features">
            {FEATURES.map((item) => (
              <article className="lp-card lp-feature" key={item.title}>
                <div className="lp-feature-icon">{item.icon}</div>
                <h3 className="lp-card-title">{item.title}</h3>
                <p className="lp-card-body">{item.body}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* 7 — Coverage */}
      <section className="lp-section lp-market-section" aria-labelledby="market-map-title">
        <div className="pc-shell">
          <SectionHeading
            className="lp-heading"
            figure="FIG 07"
            label="Market map"
            title={<>The best workflow is still scattered.</>}
          >
            <p className="lp-note">BEST-IN-CLASS PATTERNS / ONE DECISION RECORD</p>
          </SectionHeading>
          <p className="lp-market-intro">
            Each product below is strong at one part of the journey. Auditova is
            designed to connect those parts into a single, auditable decision:
            signal, challenge, verdict, and the next test worth running.
          </p>
          <div className="lp-comparison-scroll" role="region" aria-label="Competitor comparison table" tabIndex={0}>
            <table className="lp-comparison-table">
              <thead>
                <tr>
                  <th scope="col">Capability</th>
                  <th scope="col">Market examples</th>
                  <th scope="col">Best practice to keep</th>
                  <th scope="col">The Auditova standard</th>
                  <th scope="col">Direction</th>
                </tr>
              </thead>
              <tbody>
                {MARKET_MAP.map((item) => (
                  <tr key={item.capability}>
                    <th scope="row">{item.capability}</th>
                    <td>{item.leaders}</td>
                    <td>{item.bestPractice}</td>
                    <td>{item.auditOva}</td>
                    <td>
                      <Mark tone={item.tone}>{item.stage}</Mark>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="lp-market-footnote">
            Market examples summarize public product positioning and are not an
            exhaustive feature certification. The Auditova column describes the
            product direction, not a claim that every capability is live today.
          </p>
        </div>
      </section>

      {/* 8 — Coverage */}
      <section className="lp-section lp-section--tight">
        <div className="pc-shell">
          <SectionHeading
            className="lp-heading"
            figure="FIG 08"
            label="Source transparency"
            title="Coverage is stated. Gaps are visible."
          >
            <Button tone="quiet" onClick={() => go("sources")}>
              View source status <ArrowRight size={14} />
            </Button>
          </SectionHeading>
          <div className="lp-coverage">
            {COVERAGE.map((group) => {
              const enabled = group.sources.filter(
                (source) => source.state === "ENABLED",
              ).length;
              const review = group.sources.filter(
                (source) => source.state === "UNDER REVIEW",
              ).length;
              const gated = group.sources.filter(
                (source) => source.state === "CONTRACT REQUIRED",
              ).length;
              return (
                <article
                  className="lp-card lp-coverage-card"
                  key={group.category}
                >
                  <span className="lp-coverage-category">{group.category}</span>
                  <ul className="lp-coverage-list">
                    {group.sources.map((source) => (
                      <li key={source.name}>
                        <span>{source.name}</span>
                        <span className="lp-note">{source.freshness}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="lp-coverage-status">
                    {enabled > 0 && (
                      <Mark tone="support">{enabled} ENABLED</Mark>
                    )}
                    {review > 0 && (
                      <Mark tone="warning">{review} UNDER REVIEW</Mark>
                    )}
                    {gated > 0 && (
                      <Mark tone="quiet">{gated} CONTRACT REQUIRED</Mark>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* 9 — Public records */}
      <section className="lp-section lp-section--tight">
        <div className="pc-shell">
          <SectionHeading
            className="lp-heading"
            figure="FIG 09"
            label="Court records"
            title="Public records are released only with owner approval."
          >
            <Button tone="quiet" onClick={() => go("showcase-public")}>
              Public-record policy <ArrowRight size={14} />
            </Button>
          </SectionHeading>
          <article className="lp-card lp-public-records-notice">
            <span className="lp-eyebrow">CURRENT AVAILABILITY</span>
            <h3>No public catalog is shown until it is backed by a verified public-record feed.</h3>
            <p>When an owner publishes a sanitized projection, it is available by its direct public link. Private notes, respondent data, and restricted evidence are not included.</p>
          </article>
        </div>
      </section>

      {/* 10 — Waitlist */}
      <section className="lp-waitlist" id="waitlist">
        <div className="pc-shell lp-waitlist-grid">
          <div className="lp-waitlist-copy">
            <span className="lp-eyebrow">FIG 10 / PRIVATE BETA</span>
            <h2>Join the next Auditova beta cohort.</h2>
            <p>
              Auditova is an early beta operated independently by an individual.
              Tell us what you need to investigate, and we will use that context
              to prioritize access as capacity expands.
            </p>
            <span className="lp-waitlist-note">
              No purchase is required. Access and paid plans are not yet generally
              available.
            </span>
          </div>
          <form className="lp-waitlist-form" onSubmit={joinWaitlist}>
            <label htmlFor="waitlist-email">
              Email address
              <input
                id="waitlist-email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                required
                disabled={waitlistState === "loading"}
              />
            </label>
            <label htmlFor="waitlist-use-case">
              What would you put on trial? <span>Optional</span>
              <textarea
                id="waitlist-use-case"
                name="useCase"
                rows={4}
                maxLength={1000}
                placeholder="A product idea, market question, or decision you need evidence for."
                disabled={waitlistState === "loading"}
              />
            </label>
            <label className="lp-waitlist-consent" htmlFor="waitlist-consent">
              <input
                id="waitlist-consent"
                name="consent"
                type="checkbox"
                required
                disabled={waitlistState === "loading"}
              />
              <span>
                I agree that Auditova may email me about beta access. See the{" "}
                <a href="/privacy">privacy notice</a>.
              </span>
            </label>
            <Button type="submit" disabled={waitlistState === "loading"}>
              {waitlistState === "loading" ? (
                <>
                  <LoaderCircle className="waitlist-spinner" size={16} />
                  Joining waitlist
                </>
              ) : (
                <>
                  Join waitlist <ArrowRight size={15} />
                </>
              )}
            </Button>
            {waitlistState !== "idle" && (
              <p
                className={`lp-waitlist-status lp-waitlist-status-${waitlistState}`}
                role={waitlistState === "error" ? "alert" : "status"}
                aria-live="polite"
              >
                {waitlistState === "success" && <CircleCheck size={16} />}
                {waitlistState === "error" && <AlertCircle size={16} />}
                {waitlistMessage}
              </p>
            )}
          </form>
        </div>
      </section>

      {/* 11 — Pricing */}
      <section className="lp-section">
        <div className="pc-shell">
          <div className="lp-heading">
            <div>
              <span className="lp-eyebrow">FIG 11 / CLEAR LIMITS</span>
              <h2>Deeper research, stated plainly.</h2>
              <p>
                Every plan includes citations, contrary evidence and compatible
                research reuse. Limits are published before a case begins, and a
                compatible existing report never consumes a fresh-case
                allowance.
              </p>
            </div>
            <div className="section-heading-side">
              <Button tone="quiet" onClick={() => go("pricing")}>
                Full capability table <ArrowRight size={14} />
              </Button>
            </div>
          </div>
          <div className="pricing-cards">
            {PLANS.map((plan) => {
              const recommended =
                "recommended" in plan ? plan.recommended : false;
              return (
                <Plan
                  key={plan.code}
                  title={plan.title}
                  price={plan.price}
                  suffix={plan.period}
                  description={plan.description}
                  action={plan.action}
                  limits={plan.limits}
                  included={PLAN_INCLUDED}
                  recommended={recommended}
                  onClick={() => {
                    if (plan.code === "free") go("new-case");
                    else document.querySelector("#waitlist")?.scrollIntoView();
                  }}
                />
              );
            })}
          </div>
        </div>
      </section>

      {/* 12 — Final CTA */}
      <section className="lp-cta">
        <div className="pc-shell lp-cta-inner">
          <span className="lp-eyebrow">FIG 12 / THE EVIDENCE COURTROOM</span>
          <h2>
            Stop asking whether your idea sounds good. Find out what the
            evidence actually says.
          </h2>
          <div className="lp-cta-actions">
            <Button onClick={() => go("new-case")} icon={<ArrowUpRight size={16} />}>
              Open a case
            </Button>
            <Button tone="secondary" onClick={() => go("methodology")}>
              Read the methodology <ExternalLink size={14} />
            </Button>
          </div>
        </div>
      </section>
    </div>
  );
}
