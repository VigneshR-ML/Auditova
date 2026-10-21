import { ArrowRight, Download, FileText, Plus, Search, Settings2, Table2, Target } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import type { View } from "./auditova-types";

type CommandAction = {
  label: string;
  detail: string;
  view: View;
  icon: ReactNode;
};

export function CommandPalette({
  close,
  go,
}: {
  close: () => void;
  go: (view: View) => void;
}) {
  const actions: CommandAction[] = [
    {
      label: "New case",
      detail: "Open a structured research intake",
      view: "new-case",
      icon: <Plus size={16} />,
    },
    {
      label: "Research reports",
      detail: "Browse your completed evidence reports",
      view: "docket",
      icon: <FileText size={16} />,
    },
    {
      label: "Compare cases",
      detail: "Compare report dimensions and tradeoffs",
      view: "compare",
      icon: <Table2 size={16} />,
    },
    {
      label: "Create validation campaign",
      detail: "Test an evidence gap",
      view: "campaign-editor",
      icon: <Target size={16} />,
    },
    {
      label: "Export report",
      detail: "Generate a private report artifact",
      view: "exports",
      icon: <Download size={16} />,
    },
    {
      label: "Account settings",
      detail: "Manage your profile and account",
      view: "account",
      icon: <Settings2 size={16} />,
    },
  ];
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const normalizedQuery = query.trim().toLowerCase();
  const filteredActions = normalizedQuery
    ? actions.filter((action) =>
        `${action.label} ${action.detail}`.toLowerCase().includes(normalizedQuery),
      )
    : actions;
  function openAction(index: number) {
    const action = filteredActions[index];
    if (!action) return;
    go(action.view);
    close();
  }
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Tab") {
      const controls = dialogRef.current?.querySelectorAll<HTMLElement>('input, button:not([disabled])');
      const first = controls?.[0];
      const last = controls?.[controls.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (!filteredActions.length) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(index + 1, filteredActions.length - 1));
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(index - 1, 0));
    }
    if (event.key === "Enter" && event.target === inputRef.current) {
      event.preventDefault();
      openAction(activeIndex);
    }
  });
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    inputRef.current?.focus();
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, []);

  return (
    <div
      className="command-overlay"
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      <div className="command-palette">
        <div className="command-input">
          <Search size={18} />
          <input
            ref={inputRef}
            aria-label="Search workspace actions"
            placeholder="Find a workspace action…"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
          />
          <kbd>ESC</kbd>
        </div>
        <div className="command-section">
          <span>QUICK ACTIONS</span>
          {filteredActions.length ? (
            filteredActions.map((action, index) => (
              <button
                type="button"
                key={action.label}
                className={index === activeIndex ? "active" : undefined}
                onMouseMove={() => setActiveIndex(index)}
                onClick={() => openAction(index)}
              >
                <span className="command-icon">{action.icon}</span>
                <div>
                  <b>{action.label}</b>
                  <small>{action.detail}</small>
                </div>
                <ArrowRight size={15} />
              </button>
            ))
          ) : (
            <p className="command-empty">No matching action.</p>
          )}
        </div>
        <div className="command-footer">
          <span>
            <kbd>↑↓</kbd> Navigate
          </span>
          <span>
            <kbd>↵</kbd> Open
          </span>
          <button type="button" onClick={close}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
