import { useEffect, useMemo, useState, type ReactNode } from "react";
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
  isEmployed?: boolean;
  reimbursementCategoriesCount?: number;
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
  leave_ops: CalendarDays,
  approvals: ClipboardList,
  entity_policies: BookOpen,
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

const buildSidebar = (
  orgBase: string,
  permissions: string[],
  isEmployed: boolean,
  reimbursementCategoriesCount = 0,
): NavBlock[] => {
  const path = (section = "") => (section ? `${orgBase}/${section}` : orgBase || "/");
  const mySpace: NavItem[] = [link("dashboard", "Dashboard", path(), true)];

  if (isEmployed) {
    const timeChildren: NavItem[] = [
      link("attendance", "Attendance", `${path("time-leave")}?pane=attendance`),
      link("leave_requests", "Leave Requests", `${path("time-leave")}?pane=requests`),
      link("leave_balance", "Leave Balance", `${path("time-leave")}?pane=balance`),
      link("holidays", "Holiday Calendar", `${path("time-leave")}?pane=holidays`),
    ];
    const time = group("time", "Time & Attendance", timeChildren);
    if (time) mySpace.push(time);
  }

  const canManagePeople = allows(
    permissions,
    "people.invite",
    "people.edit",
    "exit.view",
    "exit.create_offboarding",
  );

  const entityChildren: NavItem[] = [];
  if (!canManagePeople && allows(permissions, "people.read")) {
    entityChildren.push(link("people", "People", path("people")));
  }
  if (allows(permissions, "knowledge.view")) {
    entityChildren.push(link("policies", "Policies", path("knowledge")));
  }
  const entityGroup = group("entity_policies_self", "Entity & Policies", entityChildren);
  if (entityGroup) mySpace.push(entityGroup);

  const payChildren: NavItem[] = [];
  if (isEmployed && allows(permissions, "compensation.self.view")) {
    payChildren.push(link("compensation", "My Compensation", path("compensation")));
  }
  const canManageReimbursement = allows(
    permissions,
    "reimbursement.categories.manage",
    "reimbursement.claims.review",
    "reimbursement.claims.finance_approve",
    "reimbursement.disbursement.manage",
    "reimbursement.reports.view",
  );
  if (
    isEmployed &&
    allows(permissions, "reimbursement.self.view", "reimbursement.self.submit") &&
    (canManageReimbursement || reimbursementCategoriesCount > 0)
  ) {
    payChildren.push(link("my_reimbursement", "My Reimbursement", path("my-reimbursement")));
  }
  const payGroup = group("finance_self", "Pay & benefits", payChildren);
  if (payGroup) mySpace.push(payGroup);

  const requestChildren: NavItem[] = [];
  const requests = group("requests", "My Requests & Helpdesk", requestChildren);
  if (requests) mySpace.push(requests);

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
      "leave.view",
      "leave.approve",
      "leave.edit",
      "leave.adjust",
      "attendance.view",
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
  const policiesAlreadyInSidebar = entityChildren.some(
    (item) => item.kind === "link" && item.id === "policies",
  );
  if (
    !policiesAlreadyInSidebar &&
    allows(permissions, "knowledge.upload", "announcements.create")
  ) {
    workforceChildren.push(link("entity_policies", "Entity Policies", path("knowledge")));
  }
  const workforce = group("management", "Management", workforceChildren);
  if (workforce) management.push(workforce);

  const financeChildren: NavItem[] = [];
  if (
    allows(
      permissions,
      "compensation.view",
      "compensation.assign",
      "compensation.components.manage",
      "compensation.templates.manage",
    )
  ) {
    financeChildren.push(link("salary", "Salary Structure", path("payroll")));
  }
  if (
    allows(
      permissions,
      "reimbursement.categories.manage",
      "reimbursement.claims.review",
      "reimbursement.claims.finance_approve",
      "reimbursement.disbursement.manage",
      "reimbursement.reports.view",
    )
  ) {
    financeChildren.push(link("reimbursement", "Reimbursement", path("reimbursement")));
  }
  const finance = group("finance", "Finance", financeChildren);
  if (finance) management.push(finance);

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

  const blocks: NavBlock[] = [{ id: "employee", items: mySpace }];
  if (management.length) blocks.push({ id: "admin", items: management });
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
      return pane !== "requests" && pane !== "balance" && pane !== "holidays";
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
  reimbursementCategoriesCount = 0,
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
    () => buildSidebar(orgBase, permissions, isEmployed, reimbursementCategoriesCount),
    [orgBase, permissions, isEmployed, reimbursementCategoriesCount],
  );
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [navFocus, setNavFocus] = useState<string | null>(null);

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

  const renderLink = (item: NavLinkItem, groupId: string | null) => {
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

  useEffect(() => {
    if (!focusedGroupId) return;
    setOpenGroups((current) =>
      current[focusedGroupId] ? current : { ...current, [focusedGroupId]: true },
    );
  }, [focusedGroupId, location.pathname, location.search]);

  const renderItem = (item: NavItem, groupId: string | null = null): ReactNode => {
    if (item.kind === "link") return renderLink(item, groupId);
    const open = Boolean(openGroups[item.id]);
    const Icon = iconFor(item.id);
    return (
      <div key={item.id} className={`workspace-nav-nest${open ? " is-open" : ""}`}>
        <button
          type="button"
          className={`workspace-nav-link workspace-nav-toggle${open ? " is-open" : ""}`}
          aria-expanded={open}
          title={item.label}
          onClick={() => {
            setOpenGroups((current) => ({ ...current, [item.id]: !current[item.id] }));
          }}
        >
          <Icon size={16} strokeWidth={2.15} aria-hidden />
          <span>{item.label}</span>
          <ChevronDown size={14} strokeWidth={2.2} className="workspace-nav-chevron" aria-hidden />
        </button>
        {open && item.children.length ? (
          <div className="workspace-nav-children">
            {item.children.map((child) => renderItem(child, item.id))}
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
        </div>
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

        <nav className="workspace-nav">
          {navBlocks.map((block, index) => (
            <div key={block.id} className="workspace-nav-group">
              {index > 0 ? <div className="workspace-nav-divider" role="separator" /> : null}
              {block.items.map((item) => renderItem(item))}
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
