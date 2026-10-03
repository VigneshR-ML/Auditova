"use client";

import {
  BarChart3,
  Bell,
  ChevronRight,
  CreditCard,
  Download,
  Globe2,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  Sun,
  Table2,
  Target,
  UserRound,
  X,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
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
          <Logo inverse />
          <small>EVIDENCE COURTROOM</small>
        </button>
        <button
          type="button"
          className="sidebar-close"
          onClick={close}
          aria-label="Close sidebar"
        >
          <X size={18} />
        </button>
      </div>
      <nav aria-label="Application navigation">
        <span className="sidebar-label">WORKSPACE</span>
        {primary.map(([id, label, Icon]) => (
          <button
            key={id}
            className={cx(view === id && "active")}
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
        <span className="sidebar-label">ACCOUNT</span>
        {utility.map(([id, label, Icon]) => (
          <button
            key={id}
            className={cx(view === id && "active")}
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
        <div className="account-chip">
          <IdentityAvatar identity={identity} />
          <div>
            <strong>{identity.name}</strong>
            <small>
              {entitlement
                ? `${entitlement.planCode.toUpperCase()} · ${entitlement.remaining} REPORTS LEFT`
                : identity.email ?? "Loading account"}
            </small>
          </div>
          <MoreHorizontal size={16} />
        </div>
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
    </aside>
  );
}

export function AppTopBar({
  view,
  go,
  onOpenCommand,
  onOpenMenu,
}: {
  view: View;
  go: (view: View) => void;
  onOpenCommand: () => void;
  onOpenMenu: () => void;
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
        <button type="button" className="app-menu-button" onClick={onOpenMenu} aria-label="Open sidebar navigation">
          <Menu size={19} />
        </button>
        <span>AUDITOVA</span>
        <ChevronRight size={13} />
        <strong>{crumbs[view] ?? "DOCKET"}</strong>
      </div>
      <div className="topbar-actions">
        <button type="button" className="app-search" onClick={onOpenCommand}>
          <Search size={15} />
          <span>Search cases, evidence, actions</span>
          <kbd>⌘K</kbd>
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label="Notifications"
        >
          <Bell size={17} />
          <i />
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
  return (
    <div className="app-shell">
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
          onOpenMenu={() => setSidebarOpen(true)}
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
