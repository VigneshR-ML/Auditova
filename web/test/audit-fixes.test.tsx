import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/api", () => ({
  api: vi.fn().mockImplementation((path: string) => Promise.resolve(path === "billing/entitlement" ? { capabilities: ["export.csv", "export.json"] } : [])),
}));

vi.mock("@/app/_components/auth-provider", () => ({
  useAuth: () => ({ user: null }),
}));

import { ConnectedExportsPage } from "@/app/_components/auditova-live-workspace";
import { Toast } from "@/app/_components/auditova-platform";
import { ShowcasePage } from "@/app/_components/auditova-public";
import { AppSidebar } from "@/app/_components/auditova-workspace-shell";

afterEach(cleanup);

describe("audit fixes", () => {
  it("offers only supported export formats", async () => {
    render(<ConnectedExportsPage reportId="report-1" go={vi.fn()} />);

    const format = await screen.findByLabelText("Export format") as HTMLSelectElement;
    expect(Array.from(format.options, (option) => option.value)).toEqual(["csv", "json"]);
  });

  it("names icon-only dismissal controls", () => {
    const dismiss = vi.fn();
    const close = vi.fn();
    render(
      <>
        <Toast message="Sign in to open your private docket." onDismiss={dismiss} />
        <AppSidebar
          view="docket"
          go={vi.fn()}
          theme="light"
          setTheme={vi.fn()}
          close={close}
        />
      </>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    fireEvent.click(screen.getByRole("button", { name: "Close workspace navigation" }));

    expect(dismiss).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not render nonfunctional showcase filter buttons", () => {
    render(<ShowcasePage go={vi.fn()} />);

    expect(screen.queryByRole("button", { name: /verdict/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /evidence strength/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /sources/i })).not.toBeInTheDocument();
  });
});
