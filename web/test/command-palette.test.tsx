import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "@/app/_components/auditova-command-palette";

afterEach(cleanup);

describe("command palette", () => {
  it("offers account settings instead of a developer specimen and dismisses on backdrop click", () => {
    const close = vi.fn();
    render(<CommandPalette close={close} go={vi.fn()} />);
    expect(screen.getByRole("button", { name: /account settings/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /design system/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("dialog"));
    expect(close).toHaveBeenCalledOnce();
  });

  it("filters actions and opens the selected action from the keyboard", () => {
    const close = vi.fn();
    const go = vi.fn();
    render(<CommandPalette close={close} go={go} />);

    const search = screen.getByRole("textbox", { name: "Search workspace actions" });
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

  it("keeps keyboard focus inside the dialog and returns it to the opener", () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    const go = vi.fn();
    const { unmount } = render(<CommandPalette close={vi.fn()} go={go} />);
    const search = screen.getByRole("textbox", { name: "Search workspace actions" });
    const close = screen.getByRole("button", { name: "Close" });
    expect(search).toHaveFocus();
    fireEvent.keyDown(search, { key: "Tab", shiftKey: true });
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "Enter" });
    expect(go).not.toHaveBeenCalled();
    fireEvent.keyDown(close, { key: "Tab" });
    expect(search).toHaveFocus();
    unmount();
    expect(opener).toHaveFocus();
    opener.remove();
  });
});
