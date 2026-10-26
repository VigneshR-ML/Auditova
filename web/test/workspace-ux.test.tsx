import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { apiMock } = vi.hoisted(() => ({ apiMock: vi.fn() }));
vi.mock("@/lib/api", async (original) => ({ ...await original<typeof import("@/lib/api")>(), api: apiMock }));
vi.mock("@/app/_components/auth-provider", () => ({ useAuth: () => ({ user: null }) }));
import { ConnectedComparePage, ConnectedDocketPage, ConnectedExportsPage, ConnectedReportPage } from "@/app/_components/auditova-live-workspace";
import { AppShell } from "@/app/_components/auditova-workspace-shell";

const cases = ["Alpha", "Beta", "Gamma", "Delta"].map((title, index) => ({
  id: `case-${index}`, title, updatedAt: "2026-10-20T00:00:00Z", cacheMode: "allow",
  latestReport: { id: `report-${index}`, freshUntil: "2026-11-20T00:00:00Z", summary: { verdict: "validate", confidence: 80, opportunity: 70, evidenceCount: 8 } },
}));
const pro = { capabilities: ["compare.3", "export.csv"] };
const comparison = { reports: cases.slice(0, 3).map((item) => ({ ...item.latestReport, version: 1, citationAuditBps: 10000 })) };
beforeEach(() => { apiMock.mockReset(); });
afterEach(cleanup);

describe("workspace task paths", () => {
  it("lets a user return to the selected research run from the docket", async () => {
    apiMock.mockImplementation((path: string) => Promise.resolve(path === "cases" ? [] : null));
    const go = vi.fn();
    render(<ConnectedDocketPage go={go} onOpenReport={vi.fn()} runId="run-1" />);
    fireEvent.click(screen.getByRole("button", { name: "Resume research run" }));
    expect(go).toHaveBeenCalledWith("proceedings");
    await screen.findByText("Your first question belongs here.");
  });

  it("offers a report chooser instead of a broken export action", async () => {
    apiMock.mockImplementation((path: string) => Promise.resolve(path === "billing/entitlement" ? pro : []));
    const go = vi.fn();
    render(<ConnectedExportsPage reportId={null} go={go} />);
    fireEvent.click(screen.getByRole("button", { name: /choose a report/i }));
    expect(go).toHaveBeenCalledWith("docket");
    expect(screen.queryByRole("button", { name: "Create export" })).not.toBeInTheDocument();
    await screen.findByText("No export jobs yet.");
  });

  it("retains prepared exports when a new export fails", async () => {
    apiMock.mockImplementation((path: string) => path === "billing/entitlement" ? Promise.resolve(pro) : path === "exports" ? Promise.resolve([
      { id: "export-1", reportId: "report-1", format: "csv", status: "ready", createdAt: "2026-10-20" },
    ]) : Promise.reject(new Error("Export unavailable")));
    render(<ConnectedExportsPage reportId="report-1" go={vi.fn()} />);
    await screen.findByText("CSV export");
    fireEvent.click(await screen.findByRole("button", { name: "Create export" }));
    await screen.findByRole("alert");
    expect(screen.getByText("CSV export")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download" })).toBeEnabled();
  });

  it("keeps the docket usable when plan details are temporarily unavailable", async () => {
    apiMock.mockImplementation((path: string) => path === "cases" ? Promise.resolve(cases) : Promise.reject(new Error("Plan unavailable")));
    render(<ConnectedDocketPage go={vi.fn()} onOpenReport={vi.fn()} />);
    await screen.findByText("Alpha");
    fireEvent.change(screen.getByRole("textbox", { name: "Search private cases" }), { target: { value: "missing" } });
    fireEvent.click(await screen.findByRole("button", { name: "Clear search" }));
    expect(await screen.findByText("Alpha")).toBeInTheDocument();
  });

  it("shows a retry, not a false empty docket, after a loading failure", async () => {
    apiMock.mockRejectedValueOnce(new Error("Offline")).mockImplementation((path: string) => Promise.resolve(path === "cases" ? [] : null));
    render(<ConnectedDocketPage go={vi.fn()} onOpenReport={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Retry loading cases" }));
    await screen.findByText("Your first question belongs here.");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lets users choose the exact comparison report and clears stale results", async () => {
    apiMock.mockImplementation((path: string) => Promise.resolve(path === "billing/entitlement" ? pro : path === "cases" ? cases : comparison));
    render(<ConnectedComparePage onOpenReport={vi.fn()} go={vi.fn()} />);
    await screen.findByRole("table");
    apiMock.mockImplementation(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole("button", { name: "Remove Beta from comparison" }));
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Comparing");
    fireEvent.change(screen.getByRole("combobox", { name: /add a report/i }), { target: { value: "report-3" } });
    await waitFor(() => expect(apiMock).toHaveBeenLastCalledWith("reports/compare", expect.objectContaining({ body: JSON.stringify({ reportIds: ["report-0", "report-2", "report-3"] }) })));
  });

  it("does not show an empty comparison while reports are loading", () => {
    apiMock.mockImplementation(() => new Promise(() => {}));
    render(<ConnectedComparePage onOpenReport={vi.fn()} go={vi.fn()} />);
    expect(screen.getByRole("status")).toHaveTextContent("Loading your reports");
    expect(screen.queryByText("Two published reports are required.")).not.toBeInTheDocument();
  });

  it("offers the missing report-to-showcase path only after loading the report", async () => {
    apiMock.mockResolvedValue({ id: "report-1", caseId: "case-1", version: 1, summary: cases[0].latestReport.summary, citationAuditBps: 10000, freshUntil: "2026-11-20", report: { niche: "Example", top5: [] } });
    const go = vi.fn();
    render(<ConnectedReportPage reportId="report-1" go={go} />);
    const create = screen.getByRole("button", { name: "Create showcase" });
    expect(create).toBeDisabled();
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    expect(go).toHaveBeenCalledWith("showcase-editor");
  });

  it("allows an Ultra user to add a fourth report", async () => {
    apiMock.mockImplementation((path: string) => Promise.resolve(path === "billing/entitlement" ? { capabilities: ["compare.10"] } : path === "cases" ? cases : comparison));
    render(<ConnectedComparePage onOpenReport={vi.fn()} go={vi.fn()} />);
    const picker = await screen.findByRole("combobox", { name: "Add a report (up to 10)" });
    expect(picker).toBeEnabled();
    fireEvent.change(picker, { target: { value: "report-3" } });
    await waitFor(() => expect(apiMock).toHaveBeenCalledWith("reports/compare", expect.objectContaining({ body: JSON.stringify({ reportIds: ["report-0", "report-1", "report-2", "report-3"] }) })));
  });

  it("only offers export formats allowed by the plan", async () => {
    apiMock.mockImplementation((path: string) => Promise.resolve(path === "billing/entitlement" ? pro : []));
    render(<ConnectedExportsPage reportId="report-1" go={vi.fn()} />);
    await screen.findByRole("button", { name: "Create export" });
    expect(screen.getByRole("option", { name: "CSV" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "JSON" })).not.toBeInTheDocument();
  });

  it("keeps downloads available when plan verification fails", async () => {
    apiMock.mockImplementation((path: string) => path === "billing/entitlement" ? Promise.reject(new Error("Offline")) : Promise.resolve([{ id: "export-1", reportId: "report-1", format: "csv", status: "ready", createdAt: "2026-10-20" }]));
    render(<ConnectedExportsPage reportId="report-1" go={vi.fn()} />);
    await screen.findByRole("alert");
    expect(await screen.findByRole("button", { name: "Download" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Create export" })).not.toBeInTheDocument();
  });

  it("moves focus into mobile navigation and returns it on Escape", async () => {
    apiMock.mockResolvedValue(null);
    render(<AppShell view="docket" go={vi.fn()} theme="light" setTheme={vi.fn()} onOpenCommand={vi.fn()}><p>Docket</p></AppShell>);
    const opener = screen.getByRole("button", { name: "Open workspace navigation" });
    fireEvent.click(opener);
    expect(screen.getByRole("button", { name: "Docket" })).toHaveFocus();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(opener).toHaveFocus();
    expect(opener).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByRole("button", { name: "Search workspace actions" })).toHaveTextContent("Find an action");
    await waitFor(() => expect(apiMock).toHaveBeenCalled());
  });
});
