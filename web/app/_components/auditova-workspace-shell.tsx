"use client";

import {
  BarChart3,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Download,
  Globe2,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Sun,
  Table2,
  Target,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "@/lib/api";
import { useAuth } from "./auth-provider";
import { workspaceIdentityFor, IdentityAvatar } from "./workspace-identity";
import { type Theme, type View } from "./auditova-types";
import type { Entitlement } from "./auditova-workspace-types";
import { Logo, cx } from "./auditova-ui";

export function AppSidebar({
  view,
  go,
  theme,
  setTheme,
  close,
}: {
  view: View;
  go: (view: View) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  close: () => void;
}) {
  const { user } = useAuth();
  const [entitlement, setEntitlement] = useState<Entitlement | null>(null);
  const identity = workspaceIdentityFor(user);
  const activeDestination = view === "report" || view === "proceedings" ? "docket" : view === "campaign-editor" || view === "campaign-analytics" ? "validation" : view === "showcase-editor" ? "showcase-manager" : view;
  const primary = [
    ["docket", "Docket", LayoutDashboard],
    ["new-case", "New case", Plus],
    ["validation", "Validation lab", Target],
    ["compare", "Compare", Table2],
    ["showcase-manager", "Showcase", Globe2],
    ["exports", "Exports", Download],
  ] as const;
  const utility = [
    ["usage", "Usage", BarChart3],
    ["billing", "Billing", CreditCard],
    ["account", "Account", UserRound],
  ] as const;
  useEffect(() => {
    let active = true;
    void api<Entitlement>("billing/entitlement")
      .then((next) => {
        if (active) setEntitlement(next);
      })
      .catch(() => {
        if (active) setEntitlement(null);
      });
    return () => {
      active = false;
    };
  }, []);
  return (
    <aside className="app-sidebar">
      <div className="sidebar-top">
        <button
          type="button"
          onClick={() => {
            go("docket");
            close();
          }}
          className="app-logo"
        >
          <Logo />
        </button>
        <button
          type="button"
          className="sidebar-close"
          onClick={close}
          aria-label="Close workspace navigation"
        >
          <X size={18} />
        </button>
      </div>
      <nav className="workspace-navigation" id="workspace-navigation" aria-label="Application navigation">
        {primary.map(([id, label, Icon]) => (
          <button
            key={id}
            className={cx(activeDestination === id && "active")}
            aria-current={activeDestination === id ? "page" : undefined}
            type="button"
            onClick={() => {
              go(id);
              close();
            }}
          >
            <Icon size={17} />
            {label}
          </button>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <details className="workspace-account" onKeyDown={(event) => { if (event.key === "Escape") { event.currentTarget.open = false; event.currentTarget.querySelector("summary")?.focus(); } }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}>
        <summary className="account-chip" aria-label={`Account menu for ${identity.name}`}>
          <IdentityAvatar identity={identity} />
          <div>
            <strong>{identity.name}</strong>
            <small>
              {entitlement
                ? `${entitlement.planCode.toUpperCase()} · ${entitlement.remaining} REPORTS LEFT`
                : identity.email ?? "Loading account"}
            </small>
          </div>
          <ChevronDown size={16} />
        </summary>
        <div className="workspace-account-panel">
          <span className="sidebar-label">YOUR WORKSPACE</span>
          {utility.map(([id, label, Icon]) => (
            <button key={id} type="button" aria-current={view === id ? "page" : undefined} onClick={(event) => { go(id); close(); event.currentTarget.closest("details")?.removeAttribute("open"); }}><Icon size={16} />{label}</button>
          ))}
        <div className="sidebar-bottom-actions">
          <button
            type="button"
            onClick={() => setTheme(theme === "light" ? "dark" : "light")}
          >
            {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
            {theme === "light" ? "Dark mode" : "Light mode"}
          </button>
          <button type="button" onClick={() => go("landing")}>
            <LogOut size={15} />
            Sign out
          </button>
        </div>
        </div>
        </details>
      </div>
    </aside>
  );
}

export function AppTopBar({
  view,
  go,
  onOpenCommand,
  onOpenMenu,
  menuOpen = false,
}: {
  view: View;
  go: (view: View) => void;
  onOpenCommand: () => void;
  onOpenMenu: () => void;
  menuOpen?: boolean;
}) {
  const { user } = useAuth();
  const identity = workspaceIdentityFor(user);
  const crumbs: Record<string, string> = {
    docket: "DOCKET",
    "new-case": "NEW CASE",
    proceedings: "PROCEEDINGS",
    report: "REPORT",
    compare: "COMPARE",
    validation: "VALIDATION LAB",
    "campaign-editor": "VALIDATION LAB / NEW CAMPAIGN",
    "campaign-analytics": "VALIDATION LAB / ANALYTICS",
    "showcase-manager": "SHOWCASE",
    "showcase-editor": "SHOWCASE / EDITOR",
    exports: "EXPORTS",
    usage: "USAGE",
    billing: "BILLING",
    account: "ACCOUNT",
    privacy: "PRIVACY",
    "design-system": "DESIGN SYSTEM",
  };
  return (
    <header className="app-topbar">
      <div className="app-crumb">
        <button type="button" className="app-menu-button" onClick={onOpenMenu} aria-label={menuOpen ? "Close workspace navigation" : "Open workspace navigation"} aria-expanded={menuOpen} aria-controls="workspace-navigation">
          <Menu size={19} />
        </button>
        <span>AUDITOVA</span>
        <ChevronRight size={13} />
        <strong>{crumbs[view] ?? "DOCKET"}</strong>
      </div>
      <div className="topbar-actions">
        <button type="button" className="app-search" onClick={onOpenCommand} aria-label="Search workspace actions">
          <Search size={15} />
          <span>Find an action</span>
          <kbd>⌘ / Ctrl K</kbd>
        </button>
        <button
          type="button"
          className="usage-mini"
          onClick={() => go("usage")}
        >
          <span>USAGE</span>
          <b>View ledger</b>
        </button>
        <button type="button" className="avatar avatar-top" onClick={() => go("account")} aria-label={`${identity.name} account`}>
          {identity.initials}
        </button>
      </div>
    </header>
  );
}

export function AppShell({
  view,
  go,
  theme,
  setTheme,
  children,
  onOpenCommand,
}: {
  view: View;
  go: (view: View) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  children: ReactNode;
  onOpenCommand: () => void;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sidebarOpen) return;
    const opener = shellRef.current?.querySelector<HTMLButtonElement>(".app-menu-button");
    shellRef.current?.querySelector<HTMLButtonElement>(".workspace-navigation button")?.focus();
    return () => opener?.focus();
  }, [sidebarOpen]);
  useEffect(() => {
    function dismiss(event: KeyboardEvent) { if (event.key === "Escape") setSidebarOpen(false); }
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, []);
  return (
    <div ref={shellRef} className={cx("app-shell", sidebarOpen && "nav-open")}>
      <div
        className={cx("sidebar-overlay", sidebarOpen && "show")}
        onClick={() => setSidebarOpen(false)}
      />
      <AppSidebar
        view={view}
        go={go}
        theme={theme}
        setTheme={setTheme}
        close={() => setSidebarOpen(false)}
      />
      <main className="app-main">
        <AppTopBar
          view={view}
          go={go}
          onOpenCommand={onOpenCommand}
          onOpenMenu={() => setSidebarOpen((open) => !open)}
          menuOpen={sidebarOpen}
        />
        {children}
      </main>
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="app-page-header">
      <div>
        <span className="figure-label">{eyebrow}</span>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
    </div>
  );
}
