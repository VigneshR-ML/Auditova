# Auditova UI Standards

These rules keep the workspace readable on desktop and narrow screens without changing product behavior.

## Layout

- Use the shared page container and keep content at `min-width: 0` so long evidence and URLs cannot widen the viewport.
- Use a spacing rhythm of 8, 12, 16, 24, 32, and 48 pixels. Do not introduce one-off spacing unless a component needs a documented exception.
- Use one primary content column for reports. Secondary evidence and metadata may become a stacked block below 980px.
- Treat tables and wide evidence matrices as scrollable regions on narrow screens, never as page-level overflow.
- Test reflow at 320 CSS pixels and at 390 x 844 CSS pixels. Content must remain usable without horizontal page scrolling.

## Type

- Body text: 14 to 16px with at least 1.5 line-height.
- Metadata labels: mono, 9 to 11px, uppercase, with increased letter spacing.
- Display headings: responsive `clamp()` sizes, short line lengths, and no fixed width that can overflow.
- Evidence excerpts and argument text must wrap long URLs and model-generated strings with `overflow-wrap: anywhere`.

## Controls

- Interactive controls use a minimum 40px height in the workspace and remain comfortably tappable on mobile.
- Every keyboard-focusable control keeps a visible focus ring; focus is never communicated by color alone.
- Buttons wrap or become full width when the action row cannot fit.
- Loading, failed, empty, and completed states must state what happened and what the user can do next.

## Evidence And Status

- Use labels, icons, and text together for pass, fail, warning, and research states.
- Show the current stage, completed stages, source coverage, and failure reason from the durable run record.
- Every claim shown in a report must expose its source or explicitly say that evidence is missing.
- Never invent TAM, SAM, SOM, pricing, or competitor facts. Display unsourced market sizing as an open research gap.

## Report Structure

Reports should read in this order:

1. Decision and confidence.
2. Recommended wedge, ICP, and why the product can win.
3. Evidence record with provenance.
4. Courtroom hearing: prosecution, defense, admitted evidence, dissent, and judge scorecard.
5. Named alternatives and observed pricing signals.
6. Preregistered validation plan and falsification criteria.
7. Conflict readings and the versioned knowledge graph.
