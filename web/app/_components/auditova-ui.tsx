import type { ReactNode } from "react";
import type { Tone, Verdict } from "./auditova-types";

export function cx(...classes: Array<string | false | undefined>) {
  return classes.filter(Boolean).join(" ");
}

export function DotMatrix({
  count = 40,
  className = "",
}: {
  count?: number;
  className?: string;
}) {
  return (
    <span className={cx("dot-matrix", className)} aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <i key={index} />
      ))}
    </span>
  );
}

export function Mark({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span className={cx("mark", `mark-${tone}`, className)}>{children}</span>
  );
}

export function VerdictBadge({
  verdict,
  small = false,
}: {
  verdict: Verdict;
  small?: boolean;
}) {
  return (
    <span
      className={cx(
        "verdict-badge",
        `verdict-${verdict.toLowerCase()}`,
        small && "verdict-small",
      )}
    >
      {verdict}
    </span>
  );
}

export function Logo({ inverse = false }: { inverse?: boolean }) {
  return (
    <span className={cx("logo", inverse && "logo-inverse")}>
      <span className="logo-mark">
        <i />
        <i />
        <i />
        <i />
      </span>
      <span>AUDITOVA</span>
    </span>
  );
}

export function Button({
  children,
  tone = "primary",
  onClick,
  icon,
  className,
  disabled,
  type = "button",
}: {
  children: ReactNode;
  tone?: "primary" | "secondary" | "quiet" | "danger";
  onClick?: () => void;
  icon?: ReactNode;
  className?: string;
  disabled?: boolean;
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      className={cx("button", `button-${tone}`, className)}
      onClick={onClick}
      disabled={disabled}
    >
      {icon}
      {children}
    </button>
  );
}

export function ScoreRule({
  label,
  value,
  tone = "ink",
  description,
}: {
  label: string;
  value: number;
  tone?: "ink" | "support" | "research" | "warning";
  description?: string;
}) {
  return (
    <div className="score-rule">
      <div className="score-rule-top">
        <span>{label}</span>
        <b>{value}</b>
      </div>
      <div className={cx("score-rule-track", `score-${tone}`)}>
        <i style={{ width: `${value}%` }} />
      </div>
      {description && <small>{description}</small>}
    </div>
  );
}

export function DocumentSection({
  figure,
  title,
  children,
}: {
  figure: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="document-section">
      <div className="document-section-title">
        <span>SECTION {figure}</span>
        <h2>{title}</h2>
      </div>
      {children}
    </section>
  );
}
