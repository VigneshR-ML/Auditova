import { ArrowRight, Download, FileText, Plus, Search, Settings2, Table2, Target } from "lucide-react";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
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
      label: "Design system",
      detail: "View shared visual components",
      view: "design-system",
      icon: <Settings2 size={16} />,
    },
  ];
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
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
    if (event.key === "Enter") {
      event.preventDefault();
      openAction(activeIndex);
    }
  });
  useEffect(() => {
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <div
      className="command-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className="command-palette">
        <div className="command-input">
          <Search size={18} />
          <input
            autoFocus
            placeholder="Search cases, evidence, campaigns, actions..."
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
