import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  BookOpen,
  Building2,
  CalendarDays,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Banknote,
  ClipboardList,
  Clock3,
  Timer,
  Fingerprint,
  Gauge,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Menu,
  // Moon,
  Receipt,
  Settings,
  Shield,
  // Sun,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { shortDisplayName } from "../lib/display-name";
import {
  hasFinanceAccess,
  hasReimbursementOpsAccess,
  hasSalaryAccess,
} from "../lib/finance-access";
import { logout, readUser } from "../lib/auth";
import NotificationBell from "./NotificationBell";
import { PersonAvatar } from "./PersonAvatar";
// import {
//   applyThemePreference,
//   readThemePreference,
//   resolvedTheme,
//   type ThemePreference,
// } from "../lib/theme";
type Props = {
  orgName: string;
  logoUrl?: string | null;
  userName?: string;
  userRole?: string;
  permissions?: string[];
  /** False for an admin who has not onboarded as an employee. */
  isEmployed?: boolean;
  orgBase?: string;
  profilePath?: string;
  onNavigate?: (to: string) => boolean;
  children: ReactNode;
};

type NavLinkItem = {
  kind: "link";
  id: string;
  name: string;
  to: string;
  end?: boolean;
};

type NavGroupItem = {
  kind: "group";
  id: string;
  label: string;
  to?: string;
  end?: boolean;
  children: NavItem[];
};

type NavItem = NavLinkItem | NavGroupItem;

type NavBlock = {
  id: "employee" | "admin";
  items: NavItem[];
};

const ICON_BY_ID: Record<string, LucideIcon> = {
  dashboard: LayoutDashboard,
  time: Clock3,
  time_leave: Timer,
  attendance: Clock3,
  entity_policies_self: BookOpen,
  leave_requests: CalendarDays,
  leave_balance: CalendarDays,
  holidays: CalendarDays,
  people: Users,
  policies: BookOpen,
  pay_benefits: Wallet,
  finance_self: Wallet,
  compensation: Banknote,
  my_reimbursement: Receipt,
  exit: LogOut,
  requests: LifeBuoy,
  overview: Gauge,
  management: Users,
  finance: Wallet,
  admin: Shield,
  people_ops: Users,
  leave_ops: Timer,
  approvals: ClipboardList,
  entity_policies: BookOpen,
  management_policies: BookOpen,
  salary: Banknote,
  reimbursement: Receipt,
  entity: Building2,
  access: Shield,
  audit: Fingerprint,
  settings: Settings,
};

const iconFor = (id: string): LucideIcon => ICON_BY_ID[id] ?? LayoutDashboard;

const allows = (permissions: string[], ...ids: string[]) =>
  ids.some((id) => permissions.includes(id));

const link = (id: string, name: string, to: string, end?: boolean): NavLinkItem => ({
  kind: "link",
  id,
  name,
  to,
  end,
});

const group = (
  id: string,
  label: string,
  children: NavItem[],
  to?: string,
): NavGroupItem | null => {
  const visible = children.filter(Boolean);
  if (!visible.length && !to) return null;
  return { kind: "group", id, label, to, children: visible };
};

const buildSidebar = (orgBase: string, permissions: string[], isEmployed = true): NavBlock[] => {
  const path = (section = "") => (section ? `${orgBase}/${section}` : orgBase || "/");
  const mySpace: NavItem[] = [link("dashboard", "Dashboard", path(), true)];

  const timeChildren: NavItem[] = [
    link("time_leave", "Attendance & Leave", path("time-leave")),
    link("holidays", "Holiday Calendar", `${path("time-leave")}?pane=holidays`),
  ];
  const time = group("time", "Time & Attendance", timeChildren);
  if (isEmployed && time) mySpace.push(time);

  const canManagePeople = allows(
    permissions,
    "people.invite",
    "people.edit",
    "exit.view",
    "exit.create_offboarding",
  );

  const entityChildren: NavItem[] = [];
  if (
    isEmployed &&
    allows(permissions, "people.read", "people.invite", "people.edit", "people.reveal_sensitive")
  ) {
    entityChildren.push(link("people", "People", `${path("people")}?view=directory`));
  }
  if (isEmployed && allows(permissions, "knowledge.view")) {
    entityChildren.push(link("policies", "Policies", path("knowledge")));
  }
  const entityGroup = group("entity_policies_self", "Entity & Policies", entityChildren);
  if (isEmployed && entityGroup) mySpace.push(entityGroup);

  const payChildren: NavItem[] = [];
  if (allows(permissions, "compensation.self.view")) {
    payChildren.push(link("compensation", "My Compensation", path("compensation")));
  }
  // Own reimbursement is employed self-service. Claim administration stays under Finance.
  if (isEmployed && allows(permissions, "reimbursement.self.view", "reimbursement.self.submit")) {
    payChildren.push(link("my_reimbursement", "My Reimbursement", path("my-reimbursement")));
  }
  const payGroup = group("finance_self", "Pay & benefits", payChildren);
  if (isEmployed && payGroup) mySpace.push(payGroup);

  const requestChildren: NavItem[] = [];
  const requests = group("requests", "My Requests & Helpdesk", requestChildren);
  if (isEmployed && requests) mySpace.push(requests);

  const management: NavItem[] = [];
  if (allows(permissions, "dashboard.view")) {
    management.push(link("overview", "Overview", path("overview")));
  }

  const workforceChildren: NavItem[] = [];
  if (canManagePeople) {
    workforceChildren.push(link("people_ops", "People", path("people")));
  }
  if (
    allows(
      permissions,
      "leave.approve",
      "leave.edit",
      "leave.adjust",
      "attendance.approve",
      "attendance.correct",
      "attendance.configure",
      "policies.configure",
    )
  ) {
    workforceChildren.push(link("leave_ops", "Leave & Attendance", path("leave")));
  }
  if (allows(permissions, "leave.approve", "attendance.approve")) {
    workforceChildren.push(link("approvals", "Approvals", path("approvals")));
  }
  if (
    allows(
      permissions,
      "knowledge.upload",
      "knowledge.configure",
      "knowledge.archive",
      "knowledge.compliance",
      "announcements.create",
    )
  ) {
    workforceChildren.push(
      link("management_policies", "Policies", `${path("knowledge")}?view=admin`),
    );
  }
  const workforce = group("management", "Management", workforceChildren);
  if (workforce) management.push(workforce);

  const financeChildren: NavItem[] = [];
  if (hasSalaryAccess(permissions)) {
    financeChildren.push(link("salary", "Salary Structure", path("payroll")));
  }
  if (hasReimbursementOpsAccess(permissions)) {
    financeChildren.push(link("reimbursement", "Reimbursement", path("reimbursement")));
  }
  const finance = group("finance", "Finance", financeChildren);
  if (hasFinanceAccess(permissions) && finance) management.push(finance);

  const adminChildren: NavItem[] = [];
  if (allows(permissions, "company.read", "company.manage")) {
    adminChildren.push(link("entity", "Entity", path("company")));
  }
  if (allows(permissions, "roles.manage")) {
    adminChildren.push(link("access", "Access & Permissions", path("access")));
  }
  if (allows(permissions, "audit.view")) {
    adminChildren.push(link("audit", "Activity Log", path("audit")));
  }
  if (allows(permissions, "settings.manage")) {
    adminChildren.push(link("settings", "Settings", path("settings")));
  }
  const admin = group("admin", "Admin", adminChildren);
  if (admin) management.push(admin);

  const blocks: NavBlock[] = [];
  if (isEmployed) blocks.push({ id: "employee", items: mySpace });
  const canSeeAdminNav =
    hasFinanceAccess(permissions) ||
    allows(
      permissions,
      "dashboard.view",
      "people.invite",
      "people.edit",
      "exit.view",
      "exit.create_offboarding",
      "leave.approve",
      "leave.edit",
      "leave.adjust",
      "attendance.approve",
      "attendance.correct",
      "attendance.configure",
      "policies.configure",
      "knowledge.upload",
      "knowledge.configure",
      "knowledge.archive",
      "knowledge.compliance",
      "announcements.create",
      "company.read",
      "company.manage",
      "roles.manage",
      "audit.view",
      "settings.manage",
    );
  if (canSeeAdminNav && management.length) blocks.push({ id: "admin", items: management });
  return blocks;
};

const pathOf = (to: string) => to.split("?")[0] ?? to;

const isItemActive = (to: string, pathname: string, search: string, end?: boolean) => {
  const path = pathOf(to);
  const query = to.includes("?") ? to.slice(to.indexOf("?") + 1) : "";
  const onPath = end
    ? pathname === path || pathname === `${path}/`
    : pathname === path || pathname.startsWith(`${path}/`);
  if (!onPath) return false;
  if (!query) {
    if (path.endsWith("/time-leave")) {
      const pane = new URLSearchParams(search).get("pane");
      return pane !== "holidays";
    }
    if (path.endsWith("/people")) {
      return new URLSearchParams(search).get("view") !== "directory";
    }
    if (path.endsWith("/knowledge")) {
      const view = new URLSearchParams(search).get("view");
      return view !== "admin";
    }
    return true;
  }
  const want = new URLSearchParams(query);
  const have = new URLSearchParams(search);
  if (path.endsWith("/time-leave") && want.get("pane") === "attendance") {
    const pane = have.get("pane");
    return !pane || pane === "attendance";
  }
  for (const [key, value] of want) {
    if (have.get(key) !== value) return false;
  }
  return true;
};

export default function OrgShell({
  orgName,
  logoUrl,
  userName,
  userRole,
  permissions = [],
  isEmployed = true,
  orgBase = "",
  profilePath,
  onNavigate,
  children,
}: Props) {
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => localStorage.getItem("hrms_sidebar_collapsed") === "1",
  );
  const [sessionUser, setSessionUser] = useState(readUser);
  // Dark mode disabled:
  // const [themePref, setThemePref] = useState<ThemePreference>(() => readThemePreference());
  const [logoFailed, setLogoFailed] = useState(false);
  // const themeResolved = resolvedTheme(themePref);

  useEffect(() => {
    setLogoFailed(false);
  }, [logoUrl]);

  const navBlocks = useMemo(
    () => buildSidebar(orgBase, permissions, isEmployed),
    [orgBase, permissions, isEmployed],
  );
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [navFocus, setNavFocus] = useState<string | null>(null);
  const [hoverGroup, setHoverGroup] = useState<string | null>(null);
  const hoverTimer = useRef<number | null>(null);

  useEffect(() => {
    // const onTheme = () => setThemePref(readThemePreference());
    const onAuth = () => setSessionUser(readUser());
    // window.addEventListener("hrms-theme-change", onTheme);
    window.addEventListener("hrms-auth-change", onAuth);
    return () => {
      // window.removeEventListener("hrms-theme-change", onTheme);
      window.removeEventListener("hrms-auth-change", onAuth);
    };
  }, []);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMobileOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const go = (to: string, action: () => void) => {
    if (onNavigate && !onNavigate(to)) return;
    action();
  };

  // Dark mode toggle disabled:
  // const toggleTheme = () => {
  //   const next: ThemePreference = themeResolved === "dark" ? "light" : "dark";
  //   setThemePref(next);
  //   applyThemePreference(next);
  // };
  // const ThemeGlyph = themeResolved === "dark" ? Sun : Moon;
  const shownName = userName ? shortDisplayName(userName, orgName, userName) : userName;
  const CollapseGlyph = sidebarCollapsed ? ChevronsRight : ChevronsLeft;

  const toggleSidebar = () => {
    setSidebarCollapsed((current) => {
      const next = !current;
      localStorage.setItem("hrms_sidebar_collapsed", next ? "1" : "0");
      return next;
    });
  };

  const renderLink = (item: NavLinkItem, groupId: string | null, blockId: NavBlock["id"]) => {
    const Icon = iconFor(item.id);
    const pathMatch = isItemActive(item.to, location.pathname, location.search, item.end);
    const active = pathMatch && !duplicateOwnedByFocus(item, groupId);
    return (
      <NavLink
        key={item.id}
        to={item.to}
        end={item.end}
        title={item.name}
        className={() => `workspace-nav-link${active ? " is-active" : ""}`}
        onClick={(event) => {
          if (groupId) setNavFocus(groupId);
          setOpenGroups((current) => {
            const next = { ...current };
            for (const block of navBlocks) {
              if (block.id === blockId) continue;
              for (const entry of block.items) {
                if (entry.kind === "group") next[entry.id] = false;
              }
            }
            return next;
          });
          if (onNavigate && !onNavigate(item.to)) {
            event.preventDefault();
          }
        }}
      >
        <Icon size={16} strokeWidth={2.15} aria-hidden />
        <span>{item.name}</span>
      </NavLink>
    );
  };

  const groups = navBlocks.flatMap((block) =>
    block.items.filter((item): item is NavGroupItem => item.kind === "group"),
  );
  const groupIsCurrent = (g: NavGroupItem) =>
    g.children.some(
      (child) =>
        child.kind === "link" &&
        isItemActive(child.to, location.pathname, location.search, child.end),
    );
  const matchingGroups = groups.filter(groupIsCurrent);
  const focusedGroupId =
    (navFocus && matchingGroups.some((g) => g.id === navFocus)
      ? navFocus
      : matchingGroups[0]?.id) ?? null;
  const duplicateOwnedByFocus = (item: NavLinkItem, groupId: string | null) => {
    if (!groupId || !focusedGroupId || groupId === focusedGroupId) return false;
    const focus = groups.find((g) => g.id === focusedGroupId);
    if (!focus) return false;
    const path = pathOf(item.to);
    return focus.children.some(
      (child) =>
        child.kind === "link" &&
        pathOf(child.to) === path &&
        isItemActive(child.to, location.pathname, location.search, child.end),
    );
  };

  const groupSide = (groupId: string) =>
    navBlocks.find((block) =>
      block.items.some((item) => item.kind === "group" && item.id === groupId),
    )?.id ?? null;

  const withOppositeClosed = (groupId: string, current: Record<string, boolean>) => {
    const side = groupSide(groupId);
    const next = { ...current, [groupId]: true };
    if (!side) return next;
    for (const block of navBlocks) {
      if (block.id === side) continue;
      for (const item of block.items) {
        if (item.kind === "group") next[item.id] = false;
      }
    }
    return next;
  };

  useEffect(() => {
    if (!focusedGroupId) return;
    const side =
      navBlocks.find((block) =>
        block.items.some((item) => item.kind === "group" && item.id === focusedGroupId),
      )?.id ?? null;
    setOpenGroups((current) => {
      const next = { ...current, [focusedGroupId]: true };
      if (side) {
        for (const block of navBlocks) {
          if (block.id === side) continue;
          for (const item of block.items) {
            if (item.kind === "group") next[item.id] = false;
          }
        }
      }
      const keys = new Set([...Object.keys(current), ...Object.keys(next)]);
      for (const key of keys) {
        if (Boolean(current[key]) !== Boolean(next[key])) return next;
      }
      return current;
    });
  }, [focusedGroupId, location.pathname, location.search, navBlocks]);

  const hoverNav = () => window.matchMedia("(hover: hover) and (min-width: 961px)").matches;

  const clearHoverTimer = () => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  };

  useEffect(() => () => clearHoverTimer(), []);

  const renderItem = (
    item: NavItem,
    groupId: string | null = null,
    blockId: NavBlock["id"] = "employee",
  ): ReactNode => {
    if (item.kind === "link") return renderLink(item, groupId, blockId);
    const open = Boolean(openGroups[item.id]);
    const current = groupIsCurrent(item);
    const hovering = hoverGroup === item.id;
    const Icon = iconFor(item.id);
    return (
      <div
        key={item.id}
        className={`workspace-nav-nest${open ? " is-open" : ""}${current ? " is-current" : ""}${
          hovering ? " is-hover" : ""
        }`}
        onMouseEnter={() => {
          if (!hoverNav()) return;
          clearHoverTimer();
          hoverTimer.current = window.setTimeout(() => setHoverGroup(item.id), 300);
        }}
        onMouseLeave={() => {
          if (!hoverNav()) return;
          clearHoverTimer();
          setHoverGroup((currentId) => (currentId === item.id ? null : currentId));
        }}
      >
        <button
          type="button"
          className={`workspace-nav-link workspace-nav-toggle${current ? " is-active" : ""}${
            open || current || hovering ? " is-open" : ""
          }`}
          aria-expanded={hovering || open || current}
          aria-haspopup={item.children.length ? "true" : undefined}
          title={item.label}
          onClick={() => {
            if (hoverNav()) return;
            setOpenGroups((currentGroups) =>
              currentGroups[item.id]
                ? { ...currentGroups, [item.id]: false }
                : withOppositeClosed(item.id, currentGroups),
            );
          }}
        >
          <Icon size={16} strokeWidth={2.15} aria-hidden />
          <span>{item.label}</span>
          <ChevronDown size={14} strokeWidth={2.2} className="workspace-nav-chevron" aria-hidden />
        </button>
        {item.children.length ? (
          <div className="workspace-nav-children">
            <div className="workspace-nav-pop">
              <div className="workspace-nav-pop-card">
                {item.children.map((child) => renderItem(child, item.id, blockId))}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div
      className={`workspace ${mobileOpen ? "is-nav-open" : ""}${sidebarCollapsed ? " is-sidebar-collapsed" : ""}`}
    >
      <button
        type="button"
        className="workspace-scrim"
        aria-label="Close navigation"
        hidden={!mobileOpen}
        onClick={() => setMobileOpen(false)}
      />

      <aside className="workspace-sidebar" aria-label="Workspace">
        <div className="workspace-brand">
          {logoUrl && !logoFailed ? (
            <img
              className="workspace-org-logo is-lead"
              src={logoUrl}
              alt=""
              title={orgName}
              onError={() => setLogoFailed(true)}
            />
          ) : (
            <span className="workspace-org-mark" aria-hidden title={orgName}>
              {orgName
                .split(/\s+/)
                .filter(Boolean)
                .slice(0, 2)
                .map((part) => part[0]?.toUpperCase() || "")
                .join("") || "ORG"}
            </span>
          )}
          <div className="workspace-brand-copy">
            <strong title={orgName}>{orgName}</strong>
            <span>Karya</span>
          </div>
          <button
            type="button"
            className="workspace-icon-btn workspace-sidebar-close"
            aria-label="Close navigation"
            onClick={() => setMobileOpen(false)}
          >
            <X size={16} strokeWidth={2.2} />
          </button>
          <button
            type="button"
            className="workspace-collapse-btn"
            aria-pressed={sidebarCollapsed}
            aria-label={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={toggleSidebar}
          >
            <CollapseGlyph size={16} strokeWidth={2.3} />
          </button>
        </div>

        <nav className="workspace-nav">
          {navBlocks.map((block, index) => (
            <div key={block.id} className="workspace-nav-group">
              {index > 0 ? (
                block.id === "admin" ? (
                  <div
                    className="workspace-nav-section-sep"
                    role="separator"
                    aria-label="Admin"
                    title="Admin"
                  >
                    <span className="workspace-nav-section-sep-label">Admin</span>
                  </div>
                ) : (
                  <div className="workspace-nav-divider" role="separator" />
                )
              ) : null}
              {block.items.map((item) => renderItem(item, null, block.id))}
            </div>
          ))}
        </nav>
      </aside>

      <div className="workspace-frame">
        <header className="workspace-topbar">
          <div className="workspace-topbar-left">
            <button
              type="button"
              className="workspace-icon-btn workspace-menu-btn"
              aria-label="Open navigation"
              aria-expanded={mobileOpen}
              onClick={() => setMobileOpen(true)}
            >
              <Menu size={16} strokeWidth={2.2} />
            </button>
          </div>

          <div className="workspace-topbar-actions">
            <NotificationBell orgBase={orgBase} onOpen={(to) => go(to, () => navigate(to))} />
            {/* Dark mode button commented out for now
            <button
              type="button"
              className="workspace-icon-btn"
              aria-label={
                themeResolved === "dark" ? "Switch to light theme" : "Switch to dark theme"
              }
              title={themeResolved === "dark" ? "Light" : "Dark"}
              onClick={toggleTheme}
            >
              <ThemeGlyph size={16} />
            </button>
            */}
            <div className="workspace-account">
              <button
                type="button"
                className="workspace-user"
                aria-label={shownName ? `${shownName} menu` : "Account menu"}
                aria-haspopup="menu"
                title={shownName ? `${shownName}${userRole ? ` · ${userRole}` : ""}` : "Account"}
              >
                <PersonAvatar
                  firstName={sessionUser?.firstName}
                  lastName={sessionUser?.lastName}
                  email={sessionUser?.email}
                  avatarUrl={sessionUser?.avatarUrl}
                  size="sm"
                  className="workspace-avatar"
                />
                {shownName ? (
                  <span className="workspace-user-meta">
                    <span className="workspace-user-name">{shownName}</span>
                    {userRole ? <span className="workspace-user-role">{userRole}</span> : null}
                  </span>
                ) : null}
              </button>
              <div className="workspace-account-menu" role="menu" aria-label="Account">
                {profilePath ? (
                  <NavLink
                    to={profilePath}
                    role="menuitem"
                    onClick={(event) => {
                      if (onNavigate && !onNavigate(profilePath)) {
                        event.preventDefault();
                      }
                    }}
                  >
                    Profile
                  </NavLink>
                ) : null}
                <button
                  type="button"
                  role="menuitem"
                  className="is-signout"
                  onClick={() =>
                    go("/login", () => {
                      logout();
                      navigate("/login", { replace: true });
                    })
                  }
                >
                  <LogOut size={14} strokeWidth={2.1} />
                  Sign out
                </button>
              </div>
            </div>
          </div>
        </header>

        <main className="workspace-content">{children}</main>
      </div>
    </div>
  );
}
