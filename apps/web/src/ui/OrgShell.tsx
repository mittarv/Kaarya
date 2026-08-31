import { useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  BookOpen,
  Building2,
  CalendarDays,
  ClipboardList,
  Clock3,
  Fingerprint,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  Settings2,
  Shield,
  Sun,
  UserRound,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { logout, readUser } from "../lib/auth";
import { applyColorScheme } from "../lib/colors";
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
  nav?: OrgNavItem[];
  mySpace?: NavigationItem | null;
  orgBase?: string;
  profilePath?: string;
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
  access_permissions: "Access",
  people_directory: "People",
  org_structure: "Structure",
  leave_management: "Leave",
  knowledge_base: "Policies",
  team_attendance: "Attendance",
  payroll_admin: "Payroll",
  company_profile: "Company",
  audit_trail: "Audit",
  org_settings: "Settings",
  my_space: "My Space",
  my_space_home: "My Space",
  my_profile: "Profile",
};

const ICON_BY_ID: Record<string, LucideIcon> = {
  my_space: LayoutDashboard,
  my_space_home: LayoutDashboard,
  my_profile: UserRound,
  company_profile: Building2,
  people_directory: Users,
  org_structure: ClipboardList,
  access_permissions: Shield,
  audit_trail: Fingerprint,
  org_settings: Settings2,
  leave_management: CalendarDays,
  knowledge_base: BookOpen,
  team_attendance: Clock3,
  payroll_admin: Wallet,
};

const ADMIN_IDS = new Set(["company_profile", "access_permissions", "audit_trail", "org_settings"]);

const iconFor = (id: string, to: string): LucideIcon => {
  if (ICON_BY_ID[id]) return ICON_BY_ID[id];
  if (to.includes("profile")) return UserRound;
  if (to.includes("settings")) return Settings2;
  if (to.includes("people")) return Users;
  if (to.includes("company")) return Building2;
  if (to.includes("access")) return Shield;
  if (to.includes("audit")) return Fingerprint;
  if (to.includes("structure")) return ClipboardList;
  if (to.includes("leave")) return CalendarDays;
  if (to.includes("attendance")) return Clock3;
  if (to.includes("payroll")) return Wallet;
  if (to.includes("knowledge")) return BookOpen;
  return LayoutDashboard;
};

const displayName = (id: string, name: string) => SHORT_NAMES[id] || name;

const groupFor = (id: string, to: string, orgBase: string): SidebarLink["group"] => {
  const profilePrefix = orgBase ? `${orgBase}/profile` : "/profile";
  if (
    id === "my_space" ||
    id === "my_space_home" ||
    id === "my_profile" ||
    to === orgBase ||
    to.startsWith(profilePrefix)
  ) {
    return "space";
  }
  if (
    ADMIN_IDS.has(id) ||
    to.startsWith(`${orgBase}/settings`) ||
    to.startsWith(`${orgBase}/access`)
  ) {
    return "admin";
  }
  return "work";
};

export default function OrgShell({
  orgName,
  logoUrl,
  userName,
  nav = [],
  mySpace,
  orgBase = "",
  profilePath = "/profile",
  onNavigate,
  children,
}: Props) {
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [themePref, setThemePref] = useState<ThemePreference>(() => readThemePreference());
  const themeResolved = resolvedTheme(themePref);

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
          ...(mySpace.children ?? []).map((child) => ({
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

  const groups = useMemo(() => {
    const space = links.filter((item) => item.group === "space");
    const work = links.filter((item) => item.group === "work");
    const admin = links.filter((item) => item.group === "admin");
    return [
      { id: "space", label: null as string | null, items: space },
      { id: "work", label: work.length ? "Work" : null, items: work },
      { id: "admin", label: admin.length ? "Admin" : null, items: admin },
    ].filter((group) => group.items.length);
  }, [links]);

  useEffect(() => {
    const onTheme = () => setThemePref(readThemePreference());
    window.addEventListener("hrms-theme-change", onTheme);
    return () => window.removeEventListener("hrms-theme-change", onTheme);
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

  const cycleTheme = () => {
    const order: ThemePreference[] = ["light", "dark", "system"];
    const next = order[(order.indexOf(themePref) + 1) % order.length] || "system";
    setThemePref(next);
    applyThemePreference(next);
    const user = readUser();
    applyColorScheme(user?.colorScheme || user?.memberships?.[0]?.organization.colorScheme);
  };

  const initials =
    userName
      ?.split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || "")
      .join("") || "U";

  return (
    <div className={`workspace ${mobileOpen ? "is-nav-open" : ""}`}>
      <button
        type="button"
        className="workspace-scrim"
        aria-label="Close navigation"
        hidden={!mobileOpen}
        onClick={() => setMobileOpen(false)}
      />

      <aside className="workspace-sidebar" aria-label="Workspace">
        <div className="workspace-brand">
          {logoUrl ? (
            <img className="workspace-org-logo is-lead" src={logoUrl} alt="" />
          ) : (
            <span className="workspace-org-mark" aria-hidden>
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
            <span>Mitt Arv HRMS</span>
          </div>
          <div className="workspace-brand-end">
            <button
              type="button"
              className="workspace-icon-btn workspace-sidebar-close"
              aria-label="Close navigation"
              onClick={() => setMobileOpen(false)}
            >
              <X size={16} strokeWidth={2.2} />
            </button>
          </div>
        </div>

        <nav className="workspace-nav">
          {groups.map((group) => (
            <div key={group.id} className="workspace-nav-group">
              {group.label ? <p className="workspace-nav-label">{group.label}</p> : null}
              {group.items.map((item) => {
                const Icon = iconFor(item.id, item.to);
                return (
                  <NavLink
                    key={item.id}
                    to={item.to}
                    end={item.end}
                    title={item.name}
                    className={({ isActive }) =>
                      `workspace-nav-link ${isActive ? "is-active" : ""}`
                    }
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
              })}
            </div>
          ))}
        </nav>

        <div className="workspace-sidebar-foot">
          <button type="button" className="workspace-theme-chip" onClick={cycleTheme}>
            {themeResolved === "dark" ? <Moon size={15} /> : <Sun size={15} />}
            <span>
              {themePref === "system" ? "System" : themePref === "dark" ? "Dark" : "Light"}
            </span>
          </button>
        </div>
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
            <div className="workspace-topbar-org">
              {logoUrl ? (
                <img className="workspace-topbar-logo" src={logoUrl} alt="" />
              ) : (
                <span className="workspace-topbar-mark" aria-hidden>
                  {orgName
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((part) => part[0]?.toUpperCase() || "")
                    .join("") || "ORG"}
                </span>
              )}
              <strong title={orgName}>{orgName}</strong>
            </div>
          </div>

          <div className="workspace-topbar-actions">
            <button
              type="button"
              className="workspace-icon-btn"
              aria-label={`Theme: ${themePref}. Click to change.`}
              title={`Theme: ${themePref}`}
              onClick={cycleTheme}
            >
              {themeResolved === "dark" ? <Moon size={16} /> : <Sun size={16} />}
            </button>
            <NavLink
              to={profilePath}
              className="workspace-user"
              title={userName ? `${userName} · Profile` : "Profile"}
              onClick={(event) => {
                if (onNavigate && !onNavigate(profilePath)) {
                  event.preventDefault();
                }
              }}
            >
              <span className="workspace-avatar" aria-hidden>
                {initials}
              </span>
              {userName ? <span className="workspace-user-name">{userName}</span> : null}
            </NavLink>
            <button
              type="button"
              className="workspace-signout"
              onClick={() =>
                go("/", () => {
                  logout();
                  navigate("/");
                })
              }
            >
              <LogOut size={15} strokeWidth={2.1} />
              <span>Sign out</span>
            </button>
          </div>
        </header>

        <main className="workspace-content">{children}</main>
      </div>
    </div>
  );
}
