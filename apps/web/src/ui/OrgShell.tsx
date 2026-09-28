import { useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  BookOpen,
  Megaphone,
  Building2,
  CalendarDays,
  ChevronsLeft,
  ChevronsRight,
  ClipboardList,
  Clock3,
  Fingerprint,
  Gauge,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings,
  Shield,
  Sun,
  UserRound,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { shortDisplayName } from "../lib/display-name";
import { logout, readUser } from "../lib/auth";
import NotificationBell from "./NotificationBell";
import { PersonAvatar } from "./PersonAvatar";
import {
  applyThemePreference,
  readThemePreference,
  resolvedTheme,
  type ThemePreference,
} from "../lib/theme";
import type { NavigationItem } from "../lib/types";

export type OrgNavItem = { to: string; label: string; end?: boolean };

type Props = {
  orgName: string;
  logoUrl?: string | null;
  userName?: string;
  userRole?: string;
  nav?: OrgNavItem[];
  mySpace?: NavigationItem | null;
  orgBase?: string;
  profilePath?: string;
  /** When true, sidebar is a single My Space list (no Operations / Admin headings). */
  employeeNav?: boolean;
  hideAdminNav?: boolean;
  onNavigate?: (to: string) => boolean;
  children: ReactNode;
};

type SidebarLink = {
  id: string;
  to: string;
  name: string;
  end?: boolean;
  group: "space" | "work" | "admin";
};

const SHORT_NAMES: Record<string, string> = {
  access_permissions: "Access & Permissions",
  people_directory: "People",
  org_structure: "Entity structure",
  leave_management: "Leave & Attendance",
  knowledge_base: "Entity Policies",
  announcements: "Announcements",
  team_attendance: "Attendance",
  payroll_admin: "Payroll",
  salary_structure: "Salary Structure",
  reimbursement: "Reimbursement",
  statutory_compliance: "Compliance",
  company_profile: "Entity",
  audit_trail: "Activity Log",
  org_settings: "Settings",
  admin_overview: "Overview",
  my_space: "Dashboard",
  my_space_home: "Dashboard",
  my_profile: "Profile",
  my_compensation: "Compensation",
  my_reimbursement: "Reimbursement",
  my_attendance: "Time & Leave",
  my_leave: "My leave",
  approvals: "Approvals",
  voluntary_exit: "Exit & Resignation",
  exit_management: "Exit and Resignation",
};

const ICON_BY_ID: Record<string, LucideIcon> = {
  my_space: LayoutDashboard,
  my_space_home: LayoutDashboard,
  my_profile: UserRound,
  my_attendance: Clock3,
  my_leave: CalendarDays,
  admin_overview: Gauge,
  company_profile: Building2,
  people_directory: Users,
  org_structure: ClipboardList,
  access_permissions: Shield,
  audit_trail: Fingerprint,
  org_settings: Settings,
  leave_management: CalendarDays,
  knowledge_base: BookOpen,
  announcements: Megaphone,
  team_attendance: Clock3,
  payroll_admin: Wallet,
  salary_structure: Wallet,
  reimbursement: Wallet,
  statutory_compliance: ClipboardList,
  my_compensation: Wallet,
  my_reimbursement: Wallet,
  voluntary_exit: LogOut,
  exit_management: LogOut,
};

const ADMIN_IDS = new Set([
  "admin_overview",
  "company_profile",
  "access_permissions",
  "audit_trail",
  "org_settings",
]);

const iconFor = (id: string, to: string): LucideIcon => {
  if (ICON_BY_ID[id]) return ICON_BY_ID[id];
  if (to.includes("profile")) return UserRound;
  if (to.includes("settings")) return Settings;
  if (to.includes("overview")) return Gauge;
  if (to.includes("people")) return Users;
  if (to.includes("company")) return Building2;
  if (to.includes("access")) return Shield;
  if (to.includes("audit")) return Fingerprint;
  if (to.includes("structure")) return ClipboardList;
  if (to.includes("leave")) return CalendarDays;
  if (to.includes("time-leave") || to.includes("attendance")) return Clock3;
  if (to.includes("approvals")) return ClipboardList;
  if (to.includes("payroll")) return Wallet;
  if (to.includes("compensation")) return Wallet;
  if (to.includes("reimbursement")) return Wallet;
  if (to.includes("knowledge")) return BookOpen;
  if (to.includes("exit")) return LogOut;
  return LayoutDashboard;
};

const displayName = (id: string, name: string) => SHORT_NAMES[id] || name;

const isSettingsLink = (item: SidebarLink) =>
  item.id === "org_settings" || /(^|\/)settings\/?$/.test(item.to);

const isProfileLink = (item: SidebarLink) =>
  item.id === "my_profile" || /(^|\/)profile\/?$/.test(item.to);

const groupFor = (id: string, to: string, orgBase: string): SidebarLink["group"] => {
  const profilePrefix = orgBase ? `${orgBase}/profile` : "/profile";
  if (
    id === "my_space" ||
    id === "my_space_home" ||
    id === "my_profile" ||
    id === "my_compensation" ||
    id === "my_reimbursement" ||
    id === "my_attendance" ||
    id === "my_leave" ||
    id === "time_leave" ||
    id === "voluntary_exit" ||
    to === orgBase ||
    to.startsWith(profilePrefix) ||
    to.includes("/compensation") ||
    to.includes("/my-reimbursement")
  ) {
    return "space";
  }
  if (
    ADMIN_IDS.has(id) ||
    to.startsWith(`${orgBase}/overview`) ||
    to.startsWith(`${orgBase}/settings`) ||
    to.startsWith(`${orgBase}/access`)
  ) {
    return "admin";
  }
  // Leave, People, Structure, etc. — Operations for admins; employees fold leave into My Space below.
  return "work";
};

export default function OrgShell({
  orgName,
  logoUrl,
  userName,
  userRole,
  nav = [],
  mySpace,
  orgBase = "",
  profilePath,
  employeeNav = false,
  hideAdminNav = false,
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
  const [themePref, setThemePref] = useState<ThemePreference>(() => readThemePreference());
  const [logoFailed, setLogoFailed] = useState(false);
  const themeResolved = resolvedTheme(themePref);

  useEffect(() => {
    setLogoFailed(false);
  }, [logoUrl]);

  const links = useMemo<SidebarLink[]>(() => {
    const fromMySpace: SidebarLink[] = mySpace
      ? [
          {
            id: mySpace.id,
            to: mySpace.to,
            name: displayName(mySpace.id, mySpace.name),
            end: true,
            group: "space",
          },
          ...(mySpace.children ?? [])
            .filter((child) => child.id !== "my_leave")
            .map((child) => ({
              id: child.id,
              to: child.to,
              name: displayName(child.id, child.name),
              group: groupFor(child.id, child.to, orgBase),
            })),
        ]
      : [];
    const fromNav: SidebarLink[] = nav.map((item) => ({
      id: item.to,
      to: item.to,
      name: item.label,
      end: item.end,
      group: groupFor(item.to, item.to, orgBase),
    }));
    const seen = new Set<string>();
    return [...fromMySpace, ...fromNav].filter((item) => {
      if (seen.has(item.to)) return false;
      seen.add(item.to);
      return true;
    });
  }, [mySpace, nav]);

  const settingsLinks = useMemo(() => links.filter(isSettingsLink), [links]);

  const groups = useMemo(() => {
    // Profile lives in the account dropdown only — never in the side panel.
    const rest = links.filter((item) => !isSettingsLink(item) && !isProfileLink(item));
    const space = rest.filter((item) => item.group === "space");
    const work = rest.filter((item) => item.group === "work");
    const admin = rest
      .filter((item) => item.group === "admin")
      .sort((a, b) => {
        const score = (item: typeof a) =>
          item.id === "admin_overview" || item.to.includes("/overview") ? 1 : 0;
        return score(b) - score(a);
      });

    // Employees: My Space only, and only these items. No Operations heading.
    if (employeeNav) {
      const allowed = new Set([
        "my_space",
        "my_attendance",
        "people_directory",
        "knowledge_base",
        "announcements",
      ]);
      return [
        {
          id: "space",
          label: null as string | null,
          items: [...space, ...work, ...admin].filter((item) => allowed.has(item.id)),
        },
      ].filter((group) => group.items.length);
    }

    // Admins / ops: Leave under Operations; Admin tools in Admin.
    return [
      { id: "space", label: null as string | null, items: space },
      { id: "work", label: work.length ? "Operations" : null, items: work },
      {
        id: "admin",
        label: !hideAdminNav && admin.length ? "Admin" : null,
        items: hideAdminNav ? [] : admin,
      },
    ].filter((group) => group.items.length);
  }, [links, employeeNav, hideAdminNav]);

  useEffect(() => {
    const onTheme = () => setThemePref(readThemePreference());
    const onAuth = () => setSessionUser(readUser());
    window.addEventListener("hrms-theme-change", onTheme);
    window.addEventListener("hrms-auth-change", onAuth);
    return () => {
      window.removeEventListener("hrms-theme-change", onTheme);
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

  const toggleTheme = () => {
    const next: ThemePreference = themeResolved === "dark" ? "light" : "dark";
    setThemePref(next);
    applyThemePreference(next);
  };

  const ThemeGlyph = themeResolved === "dark" ? Sun : Moon;
  const shownName = userName ? shortDisplayName(userName, orgName, userName) : userName;
  const CollapseGlyph = sidebarCollapsed ? ChevronsRight : ChevronsLeft;

  const toggleSidebar = () => {
    setSidebarCollapsed((current) => {
      const next = !current;
      localStorage.setItem("hrms_sidebar_collapsed", next ? "1" : "0");
      return next;
    });
  };

  const renderNavLink = (item: SidebarLink) => {
    const Icon = iconFor(item.id, item.to);
    return (
      <NavLink
        key={item.id}
        to={item.to}
        end={item.end}
        title={item.name}
        className={({ isActive }) => `workspace-nav-link ${isActive ? "is-active" : ""}`}
        onClick={(event) => {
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
          {groups.map((group) => (
            <div key={group.id} className="workspace-nav-group">
              {group.label ? <p className="workspace-nav-label">{group.label}</p> : null}
              {group.items.map(renderNavLink)}
            </div>
          ))}
        </nav>
        {settingsLinks.length ? (
          <div className="workspace-nav-foot">{settingsLinks.map(renderNavLink)}</div>
        ) : null}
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
