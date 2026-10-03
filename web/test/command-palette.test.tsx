import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "@/app/_components/auditova-command-palette";

afterEach(cleanup);

describe("command palette", () => {
  it("filters actions and opens the selected action from the keyboard", () => {
    const close = vi.fn();
    const go = vi.fn();
    render(<CommandPalette close={close} go={go} />);

    const search = screen.getByPlaceholderText("Search cases, evidence, campaigns, actions...");
    fireEvent.change(search, { target: { value: "compare" } });
    expect(screen.getByRole("button", { name: /compare cases/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /new case/i })).not.toBeInTheDocument();

    fireEvent.keyDown(search, { key: "Enter" });

    expect(go).toHaveBeenCalledWith("compare");
    expect(close).toHaveBeenCalledOnce();
  });

  it("closes when Escape is pressed", () => {
    const close = vi.fn();
    render(<CommandPalette close={close} go={vi.fn()} />);

    fireEvent.keyDown(document, { key: "Escape" });

    expect(close).toHaveBeenCalledOnce();
  });
});
