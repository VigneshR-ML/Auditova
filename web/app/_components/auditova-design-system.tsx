import { CircleCheck, CircleX, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { PageHeader } from "./auditova-workspace-shell";
import { Button, DotMatrix, Mark, VerdictBadge } from "./auditova-ui";

export function DesignSystemPage() {
  return (
    <div className="app-page design-system-page">
      <PageHeader
        eyebrow="INTERNAL / DESIGN SYSTEM"
        title="The evidence interface."
        description="A compact visual inventory for durable, accessible product implementation."
      />
      <section className="design-grid">
        <SystemPanel title="Typography">
          <div className="type-specimen">
            <span className="type-brand">PIXELIFY SANS / ACCENTS</span>
            <h2>Bricolage Grotesque for headings.</h2>
            <p>System sans for forms, evidence, and long-form reading.</p>
            <code>EXHIBIT E-031 · QUALITY/HIGH</code>
          </div>
        </SystemPanel>
        <SystemPanel title="Shared theme">
          <div className="theme-specimen">
            {[["Sky frame", "--sky-frame"], ["Paper", "--paper"], ["Surface", "--paper-strong"], ["Ink", "--ink"], ["Action", "--blue"], ["Border", "--line"]].map(([label, token]) => (
              <div key={token}><i style={{ background: `var(${token})` }} aria-hidden="true" /><b>{label}</b><code>{token}</code></div>
            ))}
          </div>
          <p className="theme-specimen-note">The same tokens adapt to light and dark mode. Use color with a text label for every state.</p>
        </SystemPanel>
        <SystemPanel title="Semantic states">
          <div className="state-line">
            <Mark tone="support">SUPPORTED</Mark>
            <Mark tone="warning">MIXED</Mark>
            <Mark tone="quiet">UNKNOWN</Mark>
            <Mark tone="against">CONTRARY</Mark>
            <Mark tone="research">RESEARCH</Mark>
          </div>
          <div className="state-line">
            <VerdictBadge verdict="BUILD" small />
            <VerdictBadge verdict="TEST" small />
            <VerdictBadge verdict="WATCH" small />
            <VerdictBadge verdict="PASS" small />
          </div>
        </SystemPanel>
        <SystemPanel title="Buttons">
          <div className="button-specimen">
            <Button>Primary action</Button>
            <Button tone="secondary">Secondary</Button>
            <Button tone="quiet">Quiet action</Button>
            <Button tone="danger">Danger</Button>
          </div>
        </SystemPanel>
        <SystemPanel title="Inputs">
          <div className="input-specimen">
            <label>
              CASE TITLE
              <input defaultValue="AI invoice follow-up" />
            </label>
            <label className="check-label">
              <input type="checkbox" defaultChecked /> Cache allowed
            </label>
            <label className="radio-label">
              <input type="radio" defaultChecked name="system-radio" /> Full
              research depth
            </label>
          </div>
        </SystemPanel>
        <SystemPanel title="Source statuses">
          <div className="state-line">
            <Mark tone="support">ENABLED</Mark>
            <Mark tone="research">PILOT</Mark>
            <Mark tone="warning">PARTIAL</Mark>
            <Mark tone="quiet">CONTRACT REQUIRED</Mark>
            <Mark tone="against">FAILED</Mark>
          </div>
        </SystemPanel>
        <SystemPanel title="States">
          <div className="system-state-grid">
            <div>
              <DotMatrix count={16} />
              <span>LOADING</span>
            </div>
            <div>
              <CircleCheck size={18} />
              <span>SUCCESS</span>
            </div>
            <div>
              <TriangleAlert size={18} />
              <span>PARTIAL</span>
            </div>
            <div>
              <CircleX size={18} />
              <span>FAILED</span>
            </div>
          </div>
        </SystemPanel>
      </section>
      <section className="component-list">
        <span>COMPONENT INDEX</span>
        <p>
          Navigation shelf · account menu · case register · command palette · verdict badge ·
          score rule · evidence card · evidence drawer · assertion card · source
          status · stage timeline · court section · jury table · campaign editor
          · response summary · export register · quota ledger · loading and error states.
        </p>
      </section>
    </div>
  );
}

function SystemPanel({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="system-panel">
      <header>
        <span>{title}</span>
        <small>COMPONENT</small>
      </header>
      {children}
    </section>
  );
}
