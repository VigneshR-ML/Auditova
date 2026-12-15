"use client";

import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Command,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  Menu,
  Table2,
  Target,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { useAuth } from "./auth-provider";
import {
  PLAN_INCLUDED,
  SOURCES,
  type View,
} from "./auditova-types";
import {
  Button,
  DotMatrix,
  Logo,
  Mark,
  ScoreRule,
  VerdictBadge,
  cx,
} from "./auditova-ui";

export function PublicHeader({
  go,
  onOpenCommand,
}: {
  go: (view: View) => void;
  onOpenCommand: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <header className="public-header" onKeyDown={(event) => {
      if (event.key === "Escape" && open) {
        setOpen(false);
        event.currentTarget.querySelector<HTMLButtonElement>(".mobile-menu")?.focus();
      }
    }}>
      <div className="pc-shell">
      <button
        className="public-logo"
        type="button"
        onClick={() => go("landing")}
        aria-label="Auditova home"
      >
        <Logo />
      </button>
      <button
        type="button"
        className="mobile-menu"
        onClick={() => setOpen(!open)}
        aria-controls="public-navigation"
        aria-expanded={open}
        aria-label={open ? "Close public navigation" : "Open public navigation"}
      >
        <Menu size={20} />
      </button>
      <nav
        id="public-navigation"
        className={cx("public-nav", open && "public-nav-open")}
        aria-label="Public navigation"
        onClick={(event) => { if ((event.target as HTMLElement).closest("button")) setOpen(false); }}
      >
        <button type="button" onClick={() => go("landing")}>
          Product
        </button>
        <button type="button" onClick={() => go("methodology")}>
          Methodology
        </button>
        <button type="button" onClick={() => go("sources")}>
          Sources
        </button>
        <button type="button" onClick={() => go("showcase-public")}>
          Court Records
        </button>
        <button type="button" onClick={() => go("pricing")}>
          Pricing
        </button>
        <button className="mobile-sign-in" type="button" onClick={() => go("sign-in")}>Sign in</button>
      </nav>
      <div className="public-actions">
        <button
          type="button"
          className="command-trigger"
          onClick={onOpenCommand}
        >
          <Command size={14} /> <span>Search</span>
          <kbd>⌘K</kbd>
        </button>
        <Button tone="quiet" onClick={() => go("sign-in")}>
          Sign in
        </Button>
        <Button
          onClick={() => go("new-case")}
          icon={<ArrowUpRight size={15} />}
        >
          Open a case
        </Button>
      </div>
      </div>
    </header>
  );
}

export function PublicFooter({ go }: { go: (view: View) => void }) {
  return (
    <footer className="public-footer">
      <div className="pc-shell">
      <div className="public-footer-brand">
        <Logo />
        <p>Evidence before investment.</p>
      </div>
      <div className="footer-links">
        <button type="button" onClick={() => go("methodology")}>
          Methodology
        </button>
        <button type="button" onClick={() => go("sources")}>
          Source status
        </button>
        <button type="button" onClick={() => go("pricing")}>
          Pricing
        </button>
        <Link href="/privacy">
          Privacy
        </Link>
        <Link href="/terms">Terms</Link>
        <Link href="/contact">Contact</Link>
      </div>
      <small>© 2026 Auditova. Evidence is not a guarantee.</small>
      </div>
    </footer>
  );
}

export function SectionHeading({
  figure,
  label,
  title,
  children,
  className = "",
}: {
  figure?: string;
  label: string;
  title: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cx("section-heading", className)}>
      <div>
        <span className="figure-label">
          {figure ?? "FIG 01"} / {label}
        </span>
        <h2>{title}</h2>
      </div>
      {children && <div className="section-heading-side">{children}</div>}
    </div>
  );
}

export function LandingPage({ go }: { go: (view: View) => void }) {
  const router = useRouter();
  return (
    <div className="public-page landing-page">
      {/* 2. Two-column hero */}
      <section className="landing-hero">
        <DotMatrix count={56} className="hero-dots" />
        <div className="hero-intro">
          <span className="figure-label">THE EVIDENCE COURTROOM / 01</span>
          <h1>Put your idea on trial before you put money into it.</h1>
          <p>
            Auditova investigates public evidence, argues the strongest case for and against your opportunity, exposes what remains unknown, and gives you the next experiment that could change the verdict.
          </p>
          <div className="hero-actions">
            <Button onClick={() => go("new-case")} icon={<ArrowUpRight size={16} />}>Open a case</Button>
            <Button tone="secondary" onClick={() => go("showcase-case")}>View a public case</Button>
          </div>
        </div>
        <article className="hero-case-file">
          <div className="case-file-top">
            <span>CASE PC-0217</span>
            <Mark tone="warning">LIVE EXAMPLE</Mark>
          </div>
          <h2>AI invoice collection for small agencies</h2>
          <div className="case-file-debate">
            <div>
              <span>CASE FOR</span>
              <p>Repeated manual follow-up is visible across independent sources.</p>
            </div>
            <div>
              <span>CASE AGAINST</span>
              <p>Dedicated-tool willingness to pay remains weak.</p>
            </div>
          </div>
          <div className="case-file-data">
            <span><b>7</b> independent sources</span>
            <span><b>31</b> evidence items</span>
            <span><b>8</b> contrary signals</span>
          </div>
          <div className="case-file-verdict">
            <VerdictBadge verdict="TEST" />
            <span>CONFIDENCE <b>62%</b></span>
          </div>
        </article>
      </section>

      {/* 3. "An idea is not evidence." section */}
      <section className="equation-section">
        <SectionHeading
          figure="FIG 02"
          label="THE QUESTION"
          title={<>An idea is <em>not</em> evidence.</>}
        />
        <div className="equations">
          {[
            ["FOUND A REDDIT POST", "PROVEN DEMAND"],
            ["PEOPLE COMPLAIN", "PEOPLE WILL PAY"],
            ["LARGE MARKET", "REACHABLE CUSTOMER"],
            ["AI AGREES", "REAL EVIDENCE"],
          ].map(([left, right]) => (
            <div className="equation" key={left}>
              <span>{left}</span>
              <b>≠</b>
              <span>{right}</span>
            </div>
          ))}
        </div>
      </section>

      {/* 4. "From claim to decision." section */}
      <section className="workflow-section">
        <SectionHeading
          figure="FIG 03"
          label="PROCEEDINGS"
          title="From claim to decision."
        />
        <div className="process-cards">
          {[
            { num: "01", title: "Intake", desc: "Structure the claim, define the target, and set research depth." },
            { num: "02", title: "Investigate", desc: "Policy-approved sources are collected within budget and freshness limits." },
            { num: "03", title: "Test the Evidence", desc: "Prosecution and defense argue from the same packet; jury scores each dimension." },
            { num: "04", title: "Decision", desc: "A judge issues a verdict with reasons, dissent, and the next experiment." },
          ].map((item) => (
            <article className="process-card" key={item.num}>
              <b>{item.num}</b>
              <h3>{item.title}</h3>
              <p>{item.desc}</p>
            </article>
          ))}
        </div>
      </section>

      {/* 5. "Every material claim points back to a source." section */}
      <section className="evidence-system-section">
        <div className="exhibit-sample">
          <div className="exhibit-ribbon">EXHIBIT E-031</div>
          <div className="exhibit-meta">
            <span>SOURCE/GITHUB</span>
            <span>CLASS/WORKAROUND</span>
            <span>QUALITY/HIGH</span>
          </div>
          <blockquote>
            &ldquo;We still maintain a separate status column just to remember who needs another reminder.&rdquo;
          </blockquote>
          <div className="exhibit-foot">
            <span>INDEPENDENT / CONFIRMED</span>
            <Button tone="quiet" onClick={() => go("showcase-case")}>Open source <ExternalLink size={13} /></Button>
          </div>
        </div>
        <div className="evidence-copy">
          <span className="figure-label">FIG 05 / EVIDENCE, NOT IMPRESSION</span>
          <h2>Every material claim points back to a source.</h2>
          <p>Evidence has provenance, freshness, quality, independence and a clear relationship to each assertion. Copies of the same statement count once.</p>
          <div className="assertion-links">
            <span><b>SUPPORTED BY</b> 4 ASSERTIONS</span>
            <span><b>CONTRADICTS</b> 2 ASSERTIONS</span>
          </div>
        </div>
      </section>

      {/* 6. "Auditova actively tries to prove you wrong." section */}
      <section className="counter-section">
        <div className="counter-head">
          <span className="figure-label">FIG 07 / CONTRADICTION MODE</span>
          <h2>Auditova actively tries to prove you wrong.</h2>
        </div>
        <div className="counter-columns">
          <article>
            <span>CASE FOR / DEFENSE</span>
            <h3>Manual chasing is an expensive, uncomfortable workflow.</h3>
            <p>Independent owners repeatedly describe the time and relationship cost of following up unpaid invoices.</p>
            <button type="button" onClick={() => go("sources")}>E-031 · E-019 · E-024</button>
          </article>
          <article>
            <span>CASE AGAINST / PROSECUTION</span>
            <h3>Existing tools may already solve the automation layer.</h3>
            <p>Most accounting products send reminders; customer-specific judgment remains the harder problem.</p>
            <button type="button" onClick={() => go("sources")}>E-044 · E-051 · E-058</button>
          </article>
        </div>
      </section>

      {/* 7. "The report is the beginning of the case." section */}
      <section className="validation-section">
        <SectionHeading
          figure="FIG 08"
          label="VALIDATION LAB"
          title="The report is the beginning of the case."
        />
        <div className="validation-features">
          {[
            { icon: <FileText size={20} />, title: "Immutable Reports", desc: "Every investigation produces a versioned, citation-audited artifact that never changes silently." },
            { icon: <Target size={20} />, title: "Validation Lab", desc: "Turn the primary unknown into a bounded experiment with qualified audiences." },
            { icon: <Table2 size={20} />, title: "Comparative Analysis", desc: "Compare reports side by side on opportunity, confidence, coverage, and unknowns." },
            { icon: <Download size={20} />, title: "Private Exports", desc: "Download CSV or JSON artifacts tied to the exact report version." },
          ].map((item, idx) => (
            <article className="validation-feature-card" key={idx}>
              <div className="validation-feature-icon">{item.icon}</div>
              <h3>{item.title}</h3>
              <p>{item.desc}</p>
            </article>
          ))}
        </div>
      </section>

      {/* 8. Coverage section */}
      <section className="source-overview">
        <SectionHeading
          figure="FIG 09"
          label="SOURCE TRANSPARENCY"
          title="Coverage is stated. Gaps are visible."
        >
          <Button tone="quiet" onClick={() => go("sources")}>View source status <ArrowRight size={14} /></Button>
        </SectionHeading>
        <div className="source-coverage-grid">
          {[
            { category: "Community", sources: ["Hacker News", "Reddit"], enabled: 1, review: 0 },
            { category: "Technical", sources: ["Stack Exchange", "GitHub"], enabled: 2, review: 0 },
            { category: "R&D", sources: ["OpenAlex", "CORDIS"], enabled: 2, review: 0 },
            { category: "Company", sources: ["SEC EDGAR"], enabled: 1, review: 0 },
            { category: "Media", sources: ["YouTube"], enabled: 0, review: 1 },
            { category: "Product", sources: ["Product Hunt"], enabled: 0, review: 0 },
          ].map((item) => (
            <div className="source-coverage-card" key={item.category}>
              <span className="source-coverage-category">{item.category}</span>
              <div className="source-coverage-sources">
                {item.sources.map((src) => (
                  <span key={src}>{src}</span>
                ))}
              </div>
              <div className="source-coverage-status">
                <Mark tone={item.enabled > 0 ? "support" : "quiet"}>
                  {item.enabled} ENABLED
                </Mark>
                {item.review > 0 && (
                  <Mark tone="warning">{item.review} UNDER REVIEW</Mark>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* 9. Public records */}
      <section className="records-preview">
        <SectionHeading
          figure="FIG 10"
          label="COURT RECORDS"
          title="Public records are released only with owner approval."
        />
        <p className="section-intro">Public records are available by direct link only after an owner publishes a sanitized projection. No catalog or aggregate count is shown without a verified public-record feed.</p>
      </section>

      {/* 10. Pricing section */}
      <section className="pricing-section">
        <div className="pricing-intro">
          <span className="figure-label">FIG 11 / CLEAR LIMITS</span>
          <h2>Deeper research, stated plainly.</h2>
          <p>Every plan includes citations and contrary evidence. Limits are visible before a case begins.</p>
        </div>
        <div className="pricing-cards">
          <Plan title="FREE" price="$0" description="Experience one complete evidence-driven decision cycle." action="Open a case" onClick={() => go("new-case")} />
          <Plan title="PRO" price="$19" suffix="/ month" description="For individual founders conducting recurring research." action="Join waitlist" onClick={() => router.push("/#waitlist")} recommended />
          <Plan title="ULTRA" price="$49" suffix="/ month" description="For deep research, R&D intelligence, and heavier throughput." action="Join waitlist" onClick={() => router.push("/#waitlist")} />
        </div>
      </section>

      {/* 11. Final CTA */}
      <section className="final-cta">
        <DotMatrix count={72} className="cta-dots" />
        <span>THE EVIDENCE COURTROOM</span>
        <h2>Stop asking whether your idea sounds good.<br />Find out what the evidence actually says.</h2>
        <Button onClick={() => go("new-case")} icon={<ArrowUpRight size={16} />}>Open a case</Button>
      </section>

    </div>
  );
}

export function PricingPage({ go }: { go: (view: View) => void }) {
  const rows = [
    ["Fresh decision cycles", "1 / month", "10 / month", "40 / month"],
    ["Compatible research", "Included", "Included", "Included"],
    ["Pain clusters", "3", "10", "20"],
    ["Evidence per cluster", "5", "20", "40"],
    ["Source depth", "Standard", "Full launch set", "Full + R&D"],
    ["Courtroom depth", "Summary", "Full", "Extended witnesses"],
    ["Reopened verdicts", "1", "10", "40"],
    ["Exports", "Share link", "CSV", "CSV + JSON"],
    ["Active validation pages", "1", "3", "20"],
  ];
  return (
    <div className="public-page pricing-page">
      <section className="page-intro">
        <span className="figure-label">PRICING / 01</span>
        <h1>Limits should be as clear as the evidence.</h1>
        <p>
          Choose the depth and frequency of your work. A compatible existing
          report never consumes a fresh-case allowance.
        </p>
      </section>
      <section className="plan-grid">
        <Plan
          title="FREE"
          price="$0"
          description="Experience one complete evidence-driven decision cycle."
          action="Open a case"
          onClick={() => go("new-case")}
        />
        <Plan
          title="PRO"
          price="$19"
          suffix="/ month"
          description="For individual founders conducting recurring research."
          action="Join waitlist"
          onClick={() => {
            go("landing");
            setTimeout(() => document.querySelector("#waitlist")?.scrollIntoView({ behavior: "smooth" }), 50);
          }}
          recommended
        />
        <Plan
          title="ULTRA"
          price="$49"
          suffix="/ month"
          description="For deep research, R&D intelligence, and heavier throughput."
          action="Join waitlist"
          onClick={() => {
            go("landing");
            setTimeout(() => document.querySelector("#waitlist")?.scrollIntoView({ behavior: "smooth" }), 50);
          }}
        />
      </section>
      <section className="pricing-table-wrap">
        <div className="pricing-table-head">
          <h2>Every capability, stated.</h2>
          <span>Usage is checked before collection. No surprise overages.</span>
        </div>
        <table className="pricing-table">
          <thead>
            <tr>
              <th>CAPABILITY</th>
              <th>FREE</th>
              <th>PRO</th>
              <th>ULTRA</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row[0]}>
                {row.map((cell, index) => (
                  <td key={`${index}-${cell}`}>
                    {index === 0 ? <strong>{cell}</strong> : cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="pricing-notes">
        <article>
          <span>01 / FRESH REPORT</span>
          <p>
            A new collection and analysis for your case. It reserves a
            decision-cycle allowance only when preflight can proceed.
          </p>
        </article>
        <article>
          <span>02 / COMPATIBLE RESEARCH</span>
          <p>
            A source- and methodology-compatible artifact. It is always labeled
            with collection date, coverage and freshness.
          </p>
        </article>
        <article>
          <span>03 / REFRESH</span>
          <p>
            A fresh investigation creates a new immutable report version. It
            never silently edits the old conclusion.
          </p>
        </article>
      </section>
      <section className="faq-section">
        <SectionHeading
          figure="FAQ"
          label="USE WITHOUT GUESSWORK"
          title="Questions founders actually ask."
        />
        {[
          [
            "Will a cached report use my allowance?",
            "No. When compatible research exists, Auditova shows its collection date, source coverage and method before you choose to open it.",
          ],
          [
            "When will paid plans be available?",
            "Paid access is not generally available during the beta. Join the waitlist and Auditova will share details as access expands.",
          ],
          [
            "Does a score mean the idea will succeed?",
            "No. Opportunity and confidence stay separate. A verdict summarizes current evidence and identifies what can change it.",
          ],
        ].map(([question, answer]) => (
          <details key={question}>
            <summary>
              {question}
              <ChevronDown size={17} />
            </summary>
            <p>{answer}</p>
          </details>
        ))}
      </section>
    </div>
  );
}

export function Plan({
  title,
  price,
  suffix,
  description,
  action,
  onClick,
  recommended = false,
  limits,
  included = PLAN_INCLUDED,
}: {
  title: string;
  price: string;
  suffix?: string;
  description: string;
  action: string;
  onClick: () => void;
  recommended?: boolean;
  limits?: readonly { readonly label: string; readonly value: string }[];
  included?: readonly string[];
}) {
  return (
    <article className={cx("plan", recommended && "plan-recommended")}>
      {recommended && (
        <Mark tone="research" className="plan-marker">
          RECOMMENDED
        </Mark>
      )}
      <span>{title}</span>
      <h2>
        {price}
        <small>{suffix}</small>
      </h2>
      <p>{description}</p>
      <div className="plan-rule" />
      {limits ? (
        <>
          <dl className="plan-limits">
            {limits.map((limit) => (
              <div key={limit.label}>
                <dt>{limit.label}</dt>
                <dd>{limit.value}</dd>
              </div>
            ))}
          </dl>
          <ul className="plan-included">
            {included.map((item) => (
              <li key={item}>
                <Check size={14} />
                {item}
              </li>
            ))}
          </ul>
        </>
      ) : (
        <ul>
          <li>
            <Check size={14} />
            Citations and contrary evidence
          </li>
          <li>
            <Check size={14} />
            Private case controls
          </li>
          <li>
            <Check size={14} />
            Visible source coverage
          </li>
        </ul>
      )}
      <Button tone={recommended ? "primary" : "secondary"} onClick={onClick}>
        {action} <ArrowRight size={14} />
      </Button>
    </article>
  );
}

export function MethodologyPage() {
  return (
    <div className="public-page methodology-page">
      <section className="method-cover">
        <DotMatrix count={64} />
        <div>
          <span className="figure-label">AUDITOVA METHOD / VERSION 1.3</span>
          <h1>Every conclusion is an argument with a record.</h1>
          <p>
            This methodology describes how Auditova distinguishes fact,
            inference, contrary evidence, uncertainty and confidence.
          </p>
        </div>
        <div className="method-index">
          <span>12 FIGURES</span>
          <span>18 DEFINITIONS</span>
          <span>PUBLIC VERSION</span>
        </div>
      </section>
      <section className="method-body">
        <aside className="method-toc">
          <span>CONTENTS</span>
          {[
            "Research philosophy",
            "Evidence classes",
            "Independence",
            "Confidence",
            "Opportunity score",
            "Contrary evidence",
            "Citation audit",
            "Limitations",
          ].map((item, index) => (
            <a href={`#method-${index}`} key={item}>
              {String(index + 1).padStart(2, "0")} {item}
            </a>
          ))}
        </aside>
        <div className="method-content">
          <MethodSection index="01" title="Research philosophy">
            Auditova does not decide whether an idea is good. It creates a
            traceable record of what current evidence supports, contradicts or
            leaves unknown. A report is a time-bound decision aid, not a
            forecast.
          </MethodSection>
          <MethodSection index="02" title="Evidence classes">
            <div className="evidence-ladder">
              {[
                ["E0", "UNSUPPORTED INFERENCE", "Not evidence"],
                ["E1", "OBSERVATION", "Broad secondary signal"],
                ["E2", "EXPRESSED PAIN", "A concrete problem"],
                ["E3", "WORKAROUND", "Manual process or substitute"],
                ["E4", "ACTIVE SEARCH", "Evaluation behavior"],
                ["E5", "EXPERIMENT ENGAGEMENT", "Observed response"],
                [
                  "E6",
                  "QUALIFIED CONVERSATION",
                  "Interview or verified discussion",
                ],
                ["E7", "COMMITMENT", "Nonfinancial action"],
                ["E8", "FINANCIAL INTENT", "Stated purchase intent"],
                ["E9", "PAYMENT", "Settled payment"],
                ["E10", "RETENTION", "Repeat use or payment"],
              ].map(([code, label, note]) => (
                <div key={code}>
                  <b>{code}</b>
                  <span>{label}</span>
                  <small>{note}</small>
                </div>
              ))}
            </div>
          </MethodSection>
          <MethodSection index="03" title="Independence and deduplication">
            The same claim copied across sites does not become multiple
            observations. Auditova uses source-native identifiers, canonical
            URLs, content hashes, semantic similarity and cross-source
            provenance to collapse copies before making frequency claims.
          </MethodSection>
          <MethodSection index="04" title="Confidence inputs">
            <div className="confidence-figure">
              <div>
                <ScoreRule label="QUALITY" value={78} tone="support" />
                <ScoreRule label="INDEPENDENCE" value={62} tone="research" />
                <ScoreRule label="RECENCY" value={74} tone="ink" />
              </div>
              <p>
                Confidence measures how strongly evidence supports the current
                assessment. It considers source quality, independence,
                relevance, recency, coverage, contradiction and jury dispersion.
                It never rises because several agents agree with weak evidence.
              </p>
            </div>
          </MethodSection>
          <MethodSection index="05" title="Opportunity score">
            Opportunity summarizes the attractiveness of the observed
            opportunity across frequency, severity, urgency, willingness to pay,
            segment clarity, reachability, competitive gap, feasibility, timing
            and risk. It is not confidence and is never displayed as a
            prediction.
          </MethodSection>
          <MethodSection index="06" title="Contrary evidence">
            Prosecution and defense receive the same evidence packet. The report
            treats a strong counterargument as a useful result, not a failure.
            Verdicts include dissent and conditions that could overturn them.
          </MethodSection>
          <MethodSection index="07" title="Citation audit">
            Every material assertion must point to permitted evidence or be
            classified as an explicit unknown. Publication fails when a cited
            evidence ID does not exist, does not belong to the case, or is not
            policy-compatible.
          </MethodSection>
          <MethodSection index="08" title="Limitations">
            Public evidence can be incomplete, stale, unrepresentative or
            inaccessible. Source status and partial coverage remain visible.
            Auditova does not infer personal identity, unsupported geography,
            or commercial demand from a single observation.
          </MethodSection>
        </div>
      </section>
    </div>
  );
}

export function MethodSection({
  index,
  title,
  children,
}: {
  index: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="method-section" id={`method-${Number(index) - 1}`}>
      <span>FIG {index}</span>
      <h2>{title}</h2>
      <div>{children}</div>
    </section>
  );
}

export function SourcesPage() {
  return (
    <div className="public-page sources-page">
      <section className="page-intro">
        <span className="figure-label">SOURCE GOVERNANCE / 01</span>
        <h1>Unavailable evidence should never disappear quietly.</h1>
        <p>
          Every connector has a source policy. The current state, access
          constraints and review date remain visible to researchers and readers.
        </p>
      </section>
      <section className="source-status-key">
        <span>STATE KEY</span>
        <Mark tone="support">ENABLED</Mark>
        <Mark tone="research">PILOT</Mark>
        <Mark tone="warning">UNDER REVIEW</Mark>
        <Mark tone="quiet">CONTRACT REQUIRED</Mark>
        <Mark tone="against">DISABLED</Mark>
      </section>
      <section className="source-table-wrap">
        <table className="source-table">
          <thead>
            <tr>
              <th>SOURCE</th>
              <th>CATEGORY</th>
              <th>ACCESS TYPE</th>
              <th>CURRENT STATE</th>
              <th>FRESHNESS</th>
              <th>ATTRIBUTION</th>
              <th>LAST POLICY REVIEW</th>
            </tr>
          </thead>
          <tbody>
            {SOURCES.map(
              ([source, category, state, freshness, attribution, review]) => (
                <tr key={source}>
                  <td>
                    <strong>{source}</strong>
                  </td>
                  <td>{category}</td>
                  <td>
                    {state === "ENABLED" ? "APPROVED PUBLIC" : "POLICY-GATED"}
                  </td>
                  <td>
                    <Mark
                      tone={
                        state === "ENABLED"
                          ? "support"
                          : state === "UNDER REVIEW"
                            ? "warning"
                            : "quiet"
                      }
                    >
                      {state}
                    </Mark>
                  </td>
                  <td>{freshness}</td>
                  <td>{attribution}</td>
                  <td>{review}</td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </section>
      <section className="source-explainer">
        <article>
          <span>01 / ROUTING</span>
          <h2>Sources are category-aware.</h2>
          <p>
            Auditova does not query every source for every case. The source
            plan records applicable, skipped, unavailable and prohibited sources
            before collection starts.
          </p>
        </article>
        <article>
          <span>02 / COVERAGE</span>
          <h2>Partial is a real state.</h2>
          <p>
            If a source fails, is rate limited, or cannot be used for a case,
            the record explains the gap and reduces coverage where relevant.
          </p>
        </article>
        <article>
          <span>03 / CONTROL</span>
          <h2>Policy can stop a connector.</h2>
          <p>
            Commercial authorization, storage rules, retention and credentials
            are runtime controls. A user preference cannot override them.
          </p>
        </article>
      </section>
    </div>
  );
}

export function ShowcasePage({ go }: { go: (view: View) => void }) {
  return (
    <div className="public-page showcase-page">
      <section className="archive-header">
        <div>
          <span className="figure-label">COURT RECORDS / PUBLIC PROJECTIONS</span>
          <h1>Public records are released individually.</h1>
          <p>
            A record is available only when its owner approves a sanitized public
            projection. Private notes, respondent data, and restricted evidence
            are excluded.
          </p>
        </div>
      </section>
      <section className="public-records-notice">
        <span>CURRENT AVAILABILITY</span>
        <h2>There is no public catalog or record count to report.</h2>
        <p>
          Auditova does not present sample cases or aggregate publication claims
          before they are supplied by a verified public-record feed. Published
          records can be opened from their direct public links.
        </p>
        <Button tone="secondary" onClick={() => go("landing")}>
          Explore Auditova <ArrowRight size={14} />
        </Button>
      </section>
    </div>
  );
}

export function AuthPage({
  go,
  mode,
}: {
  go: (view: View, authenticated?: boolean) => void;
  mode: "sign-in" | "sign-up";
}) {
  const isSignUp = mode === "sign-up";
  const { configured, signIn, signUp } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [acceptedLegal, setAcceptedLegal] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [cloudsPaused, setCloudsPaused] = useState(false);
  const inFlight = useRef(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || notice || !configured) return;
    setError("");
    setNotice("");
    if (isSignUp && !acceptedLegal) {
      setError("Accept the Terms and Privacy Notice to create an account.");
      return;
    }
    inFlight.current = true;
    setSubmitting(true);
    try {
      const message = isSignUp
        ? await signUp(email.trim(), password)
        : await signIn(email.trim(), password);
      if (message) {
        setError(message);
        return;
      }
      if (isSignUp) {
        setPassword("");
        setNotice("Check your email to confirm your account before signing in. If it has not arrived, check your spam folder.");
        return;
      }
      go("docket", true);
    } catch {
      setError("We could not connect. Your details are still here. Please try again.");
    } finally {
      inFlight.current = false;
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-page">
      <section className="auth-principle">
        <span className={cx("auth-clouds", cloudsPaused && "is-paused")} aria-hidden="true">
          <i /><i /><i />
        </span>
        <button type="button" className="auth-brand" onClick={() => go("landing")} aria-label="Auditova home"><Logo /></button>
        <div className="auth-story">
          <span className="auth-kicker">A LITTLE LESS GUESSWORK</span>
          <h2>Bring a question.<br /><em>Build a case.</em></h2>
          <p>A place for your evidence, opposing arguments, and the unknowns still worth testing.</p>
          <div className="auth-case-file" aria-label="How your case is organised">
            <span className="auth-file-tab">YOUR RESEARCH DOCKET</span>
            <div><span>01</span><strong>Ask a clear question</strong><FileText size={20} aria-hidden="true" /></div>
            <div><span>02</span><strong>Examine both sides</strong><Table2 size={20} aria-hidden="true" /></div>
            <div><span>03</span><strong>Decide what to test</strong><Target size={20} aria-hidden="true" /></div>
          </div>
        </div>
        <small>KEEP THE CURIOSITY. CHECK THE EVIDENCE.</small>
        <button type="button" className="auth-motion-toggle" aria-pressed={cloudsPaused} onClick={() => setCloudsPaused(!cloudsPaused)}>
          {cloudsPaused ? "Resume clouds" : "Pause clouds"}
        </button>
      </section>
      <section className="auth-form-panel">
        <button
          type="button"
          className="back-link"
          onClick={() => go("landing")}
        >
          <ArrowLeft size={15} /> Back to Auditova
        </button>
        <div className="auth-form">
          <span className="figure-label">
            {isSignUp ? "CREATE ACCOUNT" : "WELCOME BACK"}
          </span>
          <h1>
            {isSignUp ? "Open your research docket." : "Return to your docket."}
          </h1>
          <p>
            {isSignUp
              ? "Start with one case. You can see the source plan and usage impact before investigation begins."
              : "Sign in to access private cases, experiments and report history."}
          </p>
          {!configured && (
            <p className="auth-error" role="alert">
              Authentication is not configured for this environment.
            </p>
          )}
          {error && (
            <p className="auth-error" role="alert">
              {error}
            </p>
          )}
          {notice && (
            <p className="auth-notice" role="status">
              {notice}
            </p>
          )}
          {notice ? <Button onClick={() => go("sign-in")}>Continue to sign in <ArrowRight size={15} /></Button> : <form onSubmit={submit} aria-busy={submitting}>
            <label>
              Email
              <input
                required
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@company.com"
                autoComplete="email"
                disabled={submitting}
              />
            </label>
            <label htmlFor="auth-password">
              Password
            </label>
            <div className="auth-password-field">
              <input
                id="auth-password"
                required
                type={passwordVisible ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="••••••••••••"
                autoComplete={isSignUp ? "new-password" : "current-password"}
                minLength={isSignUp ? 8 : undefined}
                disabled={submitting}
                aria-describedby={isSignUp ? "auth-password-hint" : undefined}
              />
              <button type="button" aria-label={passwordVisible ? "Hide password" : "Show password"} aria-pressed={passwordVisible} onClick={() => setPasswordVisible(!passwordVisible)}>
                {passwordVisible ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
            {isSignUp && <small id="auth-password-hint" className="auth-field-hint">Use at least 8 characters.</small>}
            {isSignUp && (
              <label className="auth-legal-consent">
                <input
                  type="checkbox"
                  checked={acceptedLegal}
                  onChange={(event) => setAcceptedLegal(event.target.checked)}
                  required
                  disabled={submitting}
                />
                <span>
                  I agree to the <Link href="/terms" target="_blank" rel="noreferrer">Terms</Link> and acknowledge the{" "}
                  <Link href="/privacy" target="_blank" rel="noreferrer">Privacy Notice</Link> (open in new tabs).
                </span>
              </label>
            )}
            <Button type="submit" disabled={submitting || !configured || (isSignUp && !acceptedLegal)}>
              {submitting
                ? isSignUp ? "Creating account…" : "Signing in…"
                : isSignUp
                  ? "Create account"
                  : "Sign in"}{" "}
              <ArrowRight size={15} />
            </Button>
          </form>}
          <p className="auth-switch"><Link href="/auth/recovery">{isSignUp ? "Need a new confirmation email?" : "Forgot your password?"}</Link></p>
          {!notice && <p className="auth-switch">
            {isSignUp ? "Already have an account?" : "New to Auditova?"}{" "}
            <button
              type="button"
              disabled={submitting}
              onClick={() => go(isSignUp ? "sign-in" : "sign-up")}
            >
              {isSignUp ? "Sign in" : "Create an account"}
            </button>
          </p>}
        </div>
      </section>
    </div>
  );
}


export function PublicValidationFrame({ compact = false }: { compact?: boolean }) {
  return (
    <div className={cx("public-validation-frame", compact && "preview-frame")}>
      <div className="public-validation-brand">
        <Logo />
        <span>INDEPENDENT VALIDATION PAGE</span>
      </div>
      <span className="public-validation-kicker">
        A RESEARCH QUESTION FROM AUDITOVA
      </span>
      <h1>Does invoice follow-up still feel too manual for your agency?</h1>
      <p>
        We are exploring a relationship-aware assistant that could help draft,
        time and prioritize sensitive payment follow-ups.
      </p>
      <label>
        Do you work at a creative or software agency with 2–20 employees?
        <select defaultValue="">
          <option value="" disabled>
            Select one option
          </option>
          <option>Yes</option>
          <option>No</option>
          <option>Not sure</option>
        </select>
      </label>
      <div className="public-validation-options">
        <button type="button">
          I&apos;m interested <ArrowRight size={15} />
        </button>
        <button type="button">This does not solve my problem</button>
      </div>
      <label>
        Optional feedback
        <textarea
          placeholder="What is difficult about this workflow today?"
          rows={compact ? 2 : 4}
        />
      </label>
      <label className="optional-email">
        Email (optional)
        <input placeholder="you@agency.com" />
        <span>
          <input type="checkbox" /> I agree to receive follow-up about this
          research. This is separate from my response.
        </span>
      </label>
      <Button>Submit response</Button>
      <small>
        We collect only what you submit. <a href="#privacy">Privacy</a>
      </small>
    </div>
  );
}

export function PublicValidationPage() {
  return (
    <div className="public-validation-page">
      <PublicValidationFrame />
    </div>
  );
}

export function PublicCasePage({ go }: { go: (view: View) => void }) {
  return <ShowcasePage go={go} />;
}
