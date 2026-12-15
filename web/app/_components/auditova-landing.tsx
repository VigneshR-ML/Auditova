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
import { trackEvent } from "@/lib/analytics";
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
    requires: "Other people hit it too — not just one person's bad week.",
  },
  {
    assumption: "People complain loudly about it.",
    requires: "People already spend time or money working around it.",
  },
  {
    assumption: "The market is obviously large.",
    requires: "You can name and reach the people who have this problem.",
  },
  {
    assumption: "A model agreed the idea is good.",
    requires: "What people actually did — not a model agreeing with you.",
  },
];

const STEPS = [
  {
    num: "01",
    title: "Intake",
    body: "Describe the idea, pick who it is for, and choose how deep to dig. No research quota is used yet.",
  },
  {
    num: "02",
    title: "Investigate",
    body: "We gather sources within your budget and freshness limits, and show you the source plan.",
  },
  {
    num: "03",
    title: "Test the evidence",
    body: "Two sides argue from the same evidence. A jury scores each point and records disagreements.",
  },
  {
    num: "04",
    title: "Decision",
    body: "You get a verdict with reasons, dissent, and the one experiment most likely to change it.",
  },
];

const FEATURES = [
  {
    icon: <FileText size={19} />,
    title: "Versioned reports",
    body: "Every report keeps its citations and its version. Edits create a new version — nothing changes silently.",
  },
  {
    icon: <Target size={19} />,
    title: "Validation lab",
    body: "Turn the biggest unknown into a small, timed experiment with the right audience.",
  },
  {
    icon: <Table2 size={19} />,
    title: "Side-by-side comparison",
    body: "Compare reports on opportunity, confidence, sources, and the unknowns still open.",
  },
  {
    icon: <Download size={19} />,
    title: "Private exports",
    body: "Download any report as CSV or JSON, tied to the exact version you read.",
  },
];

/**
 * Checkmark matrix: every tool below does one job well; Auditova covers all
 * seven inside one case file. Marks reflect each product's public positioning
 * (primary focus), not a full feature audit — stated in the footnote.
 */
const COMPETITOR_TOOLS = [
  { name: "Skoora", sub: "idea check" },
  { name: "PainHunt", sub: "pain scanner" },
  { name: "DimeADozen", sub: "market brief" },
  { name: "IdeaApe", sub: "audience research" },
  { name: "Maze", sub: "user research" },
  { name: "Dovetail", sub: "research repo" },
  { name: "Klue", sub: "competitive intel" },
] as const;

const COVERAGE_MATRIX: {
  capability: string;
  detail: string;
  focus: number;
}[] = [
  {
    capability: "Fast idea decision",
    detail: "A clear verdict you can act on today.",
    focus: 0,
  },
  {
    capability: "Live pain discovery",
    detail: "Repeated problems with sources — not one angry post.",
    focus: 1,
  },
  {
    capability: "Cited market brief",
    detail: "Every claim linked to its source and date.",
    focus: 2,
  },
  {
    capability: "Audience language",
    detail: "Your customers' own words, kept apart from proof.",
    focus: 3,
  },
  {
    capability: "Primary validation",
    detail: "A real test with real people before you build.",
    focus: 4,
  },
  {
    capability: "Continuous learning",
    detail: "New evidence updates the verdict.",
    focus: 5,
  },
  {
    capability: "Competitive alternatives",
    detail: "Alternatives, and why a buyer would switch.",
    focus: 6,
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
      trackEvent("waitlist_signup", { source: "landing" });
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
              <span className="lp-eyebrow">FIG 01 / EVIDENCE-BACKED IDEA VALIDATION · EARLY BETA</span>
              <h1>Stress-test your startup idea against real public market evidence before you build.</h1>
              <p className="lp-lede">
                Built for solo founders, product managers, and early-stage researchers.
                Enter a one-line pitch, PRD, or market niche — Auditova pulls live public
                signals from Reddit, Hacker News, scholarly papers, and the web, argues
                both sides, and returns a cited validation report with explicit unknowns.
              </p>
              <ul className="lp-note" style={{ listStyle: "none", padding: 0, margin: "18px 0 24px", display: "grid", gap: 6, textTransform: "none", letterSpacing: "0.01em", fontSize: 13 }}>
                <li><strong>Input → Output:</strong> One-line pitch or niche → Sourced For/Against dossier, risk verdict, and validation test.</li>
                <li><strong>Why not ChatGPT or Perplexity:</strong> Generic chat summarizes and agrees with your framing. Auditova forces adversarial For vs. Against scoring, checks dated public URLs, and blocks claims without citations.</li>
              </ul>
              <div className="lp-hero-actions">
                <Button
                  onClick={() => document.querySelector("#waitlist")?.scrollIntoView({ behavior: "smooth" })}
                  icon={<ArrowRight size={16} />}
                >
                  Join early-access waitlist
                </Button>
                <Button
                  tone="secondary"
                  onClick={() => document.querySelector("#sample-verdict")?.scrollIntoView({ behavior: "smooth" })}
                >
                  Inspect sample verdict
                </Button>
              </div>
              <p className="lp-note" style={{ marginTop: 14 }}>
                Public early-access portal at app.auditova.cloud ·{" "}
                <button
                  type="button"
                  onClick={() => go("new-case")}
                  style={{ background: "none", border: 0, padding: 0, color: "inherit", textDecoration: "underline", cursor: "pointer", font: "inherit" }}
                >
                  Already invited? Sign in to open a case
                </button>
              </p>
            </div>
            <div className="lp-preview" id="sample-verdict">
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
                Every claim shows its source, the date it was collected, and any
                counter-evidence. Repeated statements are counted once. If a
                citation is missing or wrong, the report will not publish.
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
                    <b>A-012 · FOR</b>
                    <span>Manual follow-up persists outside accounting tools</span>
                  </div>
                  <p>
                    Backed by two independent operator threads describing manual
                    spreadsheet chasing alongside QuickBooks/Xero.
                  </p>
                  <div className="lp-codes" style={{ marginTop: 10 }}>
                    <span className="lp-code lp-code-support">REDDIT r/digital_agency · 14 SEP 2026</span>
                    <span className="lp-code lp-code-support">HACKER NEWS · 03 AUG 2026</span>
                  </div>
                </div>
                <div className="lp-citation-row">
                  <div className="lp-citation-assert">
                    <b>A-021 · AGAINST</b>
                    <span>Reminder automation already exists</span>
                  </div>
                  <p>
                    Counter-evidence shows Xero, FreshBooks, and Harvest ship
                    scheduled reminders out of the box — commoditizing basic nudges.
                  </p>
                  <div className="lp-codes" style={{ marginTop: 10 }}>
                    <span className="lp-code lp-code-against">WEB DOCS / XERO &amp; HARVEST · 21 SEP 2026</span>
                  </div>
                </div>
                <div className="lp-citation-row">
                  <div className="lp-citation-assert">
                    <b>A-027 · EXPLICIT UNKNOWN</b>
                    <span>Willingness to pay $49/mo for a standalone collector</span>
                  </div>
                  <p>
                    No public proof confirms agencies will pay for a separate tool
                    over built-in reminders. Next step: 7-day concierge landing test.
                  </p>
                  <div className="lp-codes" style={{ marginTop: 10 }}>
                    <span className="lp-code lp-code-quiet">EXPLICIT UNKNOWN · TEST FIRST</span>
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
                Agency owners describe the hours and the awkward follow-ups
                chasing unpaid invoices — and keep extra tools running beside
                their accounting software to cope.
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
                BACKED BY 2 INDEPENDENT SOURCES DESCRIBING WORKAROUNDS
              </div>
            </article>
            <div className="lp-debate-axis" aria-hidden="true">
              <span>VS</span>
            </div>
            <article className="lp-debate-card lp-debate-prosecution">
              <span className="lp-debate-role">Prosecution / case against</span>
              <h3>Existing tools may already solve the automation layer.</h3>
              <p>
                Most accounting tools already send reminders on schedule. The
                hard part is judging each customer — and a buyer may not pay
                twice for that.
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
                STRONG COUNTER-EVIDENCE, STILL UNRESOLVED AT PUBLICATION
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
            Each tool below does one job well. Auditova covers all seven in one
            case file, so you never have to stitch five products together.
          </p>
          <div
            className="lp-comparison-scroll"
            role="region"
            aria-label="Competitor comparison table"
            tabIndex={0}
          >
            <table className="lp-comparison-table">
              <thead>
                <tr>
                  <th scope="col">What you get</th>
                  {COMPETITOR_TOOLS.map((tool) => (
                    <th scope="col" key={tool.name}>
                      <span className="lp-cmp-tool">{tool.name}</span>
                      <span className="lp-cmp-tool-sub">{tool.sub}</span>
                    </th>
                  ))}
                  <th scope="col" className="lp-cmp-auditova">
                    <span className="lp-cmp-tool">Auditova</span>
                    <span className="lp-cmp-tool-sub">one case file</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {COVERAGE_MATRIX.map((row) => (
                  <tr key={row.capability}>
                    <th scope="row">
                      {row.capability}
                      <span className="lp-cmp-detail">{row.detail}</span>
                    </th>
                    {COMPETITOR_TOOLS.map((tool, index) => (
                      <td key={tool.name}>
                        {index === row.focus ? (
                          <span className="lp-cmp-yes">✓</span>
                        ) : (
                          <span className="lp-cmp-no">—</span>
                        )}
                      </td>
                    ))}
                    <td className="lp-cmp-auditova">
                      <span className="lp-cmp-yes">✓</span>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row">Capabilities covered</th>
                  {COMPETITOR_TOOLS.map((tool) => (
                    <td key={tool.name}>1 / 7</td>
                  ))}
                  <td className="lp-cmp-auditova lp-cmp-total">7 / 7</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="lp-cmp-legend">
            <span>
              <span className="lp-cmp-yes">✓</span> covers it
            </span>
            <span>
              <span className="lp-cmp-no">—</span> not its focus
            </span>
          </p>
          <p className="lp-market-footnote">
            Competitor marks reflect each tool&apos;s public positioning — its
            primary focus — and are not a full feature audit. Auditova marks
            are capabilities shipped in the product today; some interface views
            are still rolling out.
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
            <p>Owners share a cleaned version at a direct link. Private notes, participant details, and restricted evidence are never included.</p>
          </article>
        </div>
      </section>

      {/* 10 — Waitlist */}
      <section className="lp-waitlist" id="waitlist">
        <div className="pc-shell lp-waitlist-grid">
          <div className="lp-waitlist-copy">
            <span className="lp-eyebrow">FIG 10 / EARLY ACCESS WAITLIST</span>
            <h2>Get priority access when the next beta wave opens.</h2>
            <p>
              Auditova is an independent early beta built and operated by a solo
              founder. No account or credit card is required to join. Tell us
              what idea or market you want to stress-test — we prioritize
              invites for builders with an active decision to make.
            </p>
            <p style={{ marginTop: 14 }}>
              <strong>What happens next:</strong> You get instant confirmation
              here, and when your cohort opens we email your private invite link
              from <code>support@auditova.cloud</code>.
            </p>
            <span className="lp-waitlist-note">
              No purchase required · Paid plans launch after private beta validation.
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
                Every plan includes citations, contrary evidence, and reusable
                research. Limits are published before a case starts, and
                reusing a compatible existing report does not use up a fresh
                case.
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
