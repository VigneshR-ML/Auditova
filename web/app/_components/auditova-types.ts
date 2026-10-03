

export type Verdict = "BUILD" | "TEST" | "WATCH" | "PASS";
export type Theme = "light" | "dark";
export type View =
  | "landing"
  | "pricing"
  | "methodology"
  | "sources"
  | "showcase-public"
  | "showcase-case"
  | "sign-in"
  | "sign-up"
  | "docket"
  | "new-case"
  | "proceedings"
  | "report"
  | "compare"
  | "validation"
  | "campaign-editor"
  | "campaign-analytics"
  | "validation-public"
  | "showcase-manager"
  | "showcase-editor"
  | "exports"
  | "usage"
  | "billing"
  | "account"
  | "privacy"
  | "design-system";

export type Tone =
  "neutral" | "support" | "against" | "warning" | "research" | "quiet";

export const SOURCES = [
  [
    "OpenAlex",
    "R&D",
    "ENABLED",
    "30 DAYS",
    "Citation required",
    "29 SEP 2026",
  ],
  [
    "arXiv",
    "R&D",
    "ENABLED",
    "30 DAYS",
    "Citation required",
    "29 SEP 2026",
  ],
  [
    "Europe PMC",
    "R&D",
    "ENABLED",
    "30 DAYS",
    "Citation required",
    "29 SEP 2026",
  ],
  [
    "Crossref",
    "R&D",
    "ENABLED",
    "30 DAYS",
    "Citation required",
    "29 SEP 2026",
  ],
  [
    "Hacker News",
    "COMMUNITY",
    "UNDER REVIEW",
    "7 DAYS",
    "Link required",
    "29 SEP 2026",
  ],
  [
    "Stack Exchange",
    "TECHNICAL",
    "UNDER REVIEW",
    "4 DAYS",
    "Link required",
    "29 SEP 2026",
  ],
  [
    "GitHub",
    "PRODUCT",
    "UNDER REVIEW",
    "2 DAYS",
    "Link required",
    "29 SEP 2026",
  ],
  ["CORDIS", "R&D", "UNDER REVIEW", "30 DAYS", "Attribution", "29 SEP 2026"],
  [
    "SEC EDGAR",
    "COMPANY",
    "UNDER REVIEW",
    "1 DAY",
    "Source link",
    "29 SEP 2026",
  ],
  [
    "YouTube",
    "MEDIA",
    "UNDER REVIEW",
    "14 DAYS",
    "Channel link",
    "20 SEP 2026",
  ],
  [
    "Reddit",
    "COMMUNITY",
    "CONTRACT REQUIRED",
    "—",
    "Not available",
    "27 SEP 2026",
  ],
  [
    "Product Hunt",
    "PRODUCT",
    "CONTRACT REQUIRED",
    "—",
    "Not available",
    "27 SEP 2026",
  ],
];

/**
 * Plan copy is transcribed from verified product data, not invented:
 * - Fresh-report allowances mirror `PLAN_ALLOWANCES` in
 *   `src/auditova/store/repository.py`.
 * - Validation page caps mirror the `validation.N` capability grants.
 * - Depth and export rows mirror `PLAN_CAPABILITIES` and the capability
 *   comparison table rendered by the pricing view.
 */
export const PLANS = [
  {
    code: "free" as const,
    title: "FREE",
    price: "$0",
    period: "/ month",
    description: "Experience one complete evidence-driven decision cycle.",
    action: "Open a case",
    limits: [
      { label: "Fresh reports", value: "1 / month" },
      { label: "Pain clusters", value: "3" },
      { label: "Evidence per cluster", value: "5" },
      { label: "Source depth", value: "Standard" },
      { label: "Courtroom depth", value: "Summary" },
      { label: "Validation pages", value: "1" },
      { label: "Exports", value: "Share link" },
    ],
  },
  {
    code: "pro" as const,
    title: "PRO",
    price: "$19",
    period: "/ month",
    description: "For individual founders conducting recurring research.",
    action: "Join waitlist",
    recommended: true,
    limits: [
      { label: "Fresh reports", value: "10 / month" },
      { label: "Pain clusters", value: "10" },
      { label: "Evidence per cluster", value: "20" },
      { label: "Source depth", value: "Full launch set" },
      { label: "Courtroom depth", value: "Full" },
      { label: "Validation pages", value: "3" },
      { label: "Exports", value: "CSV" },
    ],
  },
  {
    code: "ultra" as const,
    title: "ULTRA",
    price: "$49",
    period: "/ month",
    description: "For deep research, R&D intelligence, and heavier throughput.",
    action: "Join waitlist",
    limits: [
      { label: "Fresh reports", value: "40 / month" },
      { label: "Pain clusters", value: "20" },
      { label: "Evidence per cluster", value: "40" },
      { label: "Source depth", value: "Full + R&D" },
      { label: "Courtroom depth", value: "Extended witnesses" },
      { label: "Validation pages", value: "20" },
      { label: "Exports", value: "CSV + JSON" },
    ],
  },
] as const;

/** Included on every plan. Stated once so the plan cards can show real differences. */
export const PLAN_INCLUDED = [
  "Citations and contrary evidence",
  "Compatible research reuse",
  "Visible source coverage",
] as const;

export const APP_VIEWS = new Set<View>([
  "docket",
  "new-case",
  "proceedings",
  "report",
  "compare",
  "validation",
  "campaign-editor",
  "campaign-analytics",
  "showcase-manager",
  "showcase-editor",
  "exports",
  "usage",
  "billing",
  "account",
  "privacy",
  "design-system",
]);
