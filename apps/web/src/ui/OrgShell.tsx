import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import {
  BookOpen,
  Building2,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Banknote,
  ClipboardList,
  Clock3,
  Timer,
  FileText,
  Trophy,
  Fingerprint,
  Gauge,
  HandCoins,
  LayoutDashboard,
  Lock,
  LogOut,
  Mail,
  Megaphone,
  Menu,
  Network,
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
import { EntityIcon } from "./EntityIcons";
import { shortDisplayName } from "../lib/display-name";
import {
  hasForm16Access,
  hasPayrollAccess,
  hasPayrollLockAccess,
  hasReimbursementOpsAccess,
  hasSalaryAccess,
} from "../lib/finance-access";
import { canParticipateInRewards, hasRewardsAdminAccess } from "../lib/rewards-access";
import { isModuleEnabled, type ModuleLike } from "../lib/module-access";
import { logout, readUser, refreshEntityMemberships } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  activeMembership,
  homePathForMembership,
  membershipByOrganizationId,
  roleLabelForMembership,
  switchableEntityMemberships,
} from "../lib/org-routes";
import NotificationBell from "./NotificationBell";
import AnnouncementCenter from "./AnnouncementCenter";
import { PersonAvatar } from "./PersonAvatar";
import ConfirmDialog from "./ConfirmDialog";
import Select from "./Select";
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
  /** Whether the Rewards & Recognition module is turned on for this organization. */
  rewardsEnabled?: boolean;
  payrollEnabled?: boolean;
  reimbursementsEnabled?: boolean;
  /** Active modules enabled for this organization. */
  modules?: ReadonlyArray<ModuleLike>;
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
  org_chart: Network,
  policies: BookOpen,
  pay_benefits: Wallet,
  finance_self: Wallet,
  compensation: Banknote,
  my_reimbursement: Receipt,
  my_payslips: FileText,
  rewards: Trophy,
  rewards_admin: Trophy,
  exit: LogOut,
  requests: ClipboardList,
  my_requests: ClipboardList,
  overview: Gauge,
  management: Users,
  finance: Wallet,
  admin: Shield,
  structure: Building2,
  people_ops: Users,
  leave_ops: Timer,
  leave_by_email: Mail,
  approvals: ClipboardList,
  entity_policies: BookOpen,
  management_policies: BookOpen,
  salary: Banknote,
  reimbursement: Receipt,
  payroll_runs: HandCoins,
  payroll_locks: Lock,
  form16: FileText,
  entity: EntityIcon as unknown as LucideIcon,
  access: Shield,
  audit: Fingerprint,
  settings: Settings,
  announcements: Megaphone,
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
  isEmployed = true,
  rewardsEnabled = false,
  payrollEnabled = false,
  reimbursementsEnabled = false,
  modules?: ReadonlyArray<ModuleLike>,
): NavBlock[] => {
  const path = (section = "") => (section ? `${orgBase}/${section}` : orgBase || "/");
  const mySpace: NavItem[] = [link("dashboard", "Dashboard", path(), true)];
  if (isEmployed) {
    mySpace.push(link("my_requests", "My Requests", path("my-requests")));
  }

  const attendanceOn = modules ? isModuleEnabled(modules, "attendance") : true;
  const leaveOn = modules ? isModuleEnabled(modules, "leave") : true;
  const rewardsOn = modules ? isModuleEnabled(modules, "rewards") : rewardsEnabled;
  const payrollOn = modules ? isModuleEnabled(modules, "payroll") : payrollEnabled;
  const reimbursementsOn = modules
    ? isModuleEnabled(modules, "reimbursements")
    : reimbursementsEnabled;
  const accessOn = modules ? isModuleEnabled(modules, "access") : true;
  const knowledgeOn = modules ? isModuleEnabled(modules, "knowledge") : true;
  const employeesOn = modules ? isModuleEnabled(modules, "employees") : true;

  const timeChildren: NavItem[] = [];
  if (attendanceOn && leaveOn) {
    timeChildren.push(link("time_leave", "Attendance & Leave", path("time-leave")));
    timeChildren.push(link("holidays", "Holiday Calendar", `${path("time-leave")}?pane=holidays`));
  } else if (attendanceOn) {
    timeChildren.push(link("time_leave", "Attendance", path("time-leave")));
    timeChildren.push(link("holidays", "Holiday Calendar", `${path("time-leave")}?pane=holidays`));
  } else if (leaveOn) {
    timeChildren.push(link("time_leave", "Leave Requests", `${path("time-leave")}?pane=requests`));
  }
  const timeGroupTitle =
    attendanceOn && leaveOn ? "Time & Attendance" : attendanceOn ? "Attendance" : "Time & Leave";
  const time = group("time", timeGroupTitle, timeChildren);
  if (isEmployed && time) mySpace.push(time);

  const canManagePeople = allows(
    permissions,
    "people.invite",
    "people.bulk_onboard",
    "people.edit",
    "exit.view",
    "exit.create_offboarding",
  );

  const hasPeople =
    isEmployed &&
    employeesOn &&
    allows(
      permissions,
      "people.read",
      "people.invite",
      "people.bulk_onboard",
      "people.edit",
      "people.reveal_sensitive",
    );
  const hasPolicies = isEmployed && knowledgeOn && allows(permissions, "knowledge.view");

  if (hasPeople && hasPolicies) {
    const entityGroup = group("entity_policies_self", "People & Policies", [
      link("people", "People directory", `${path("people")}?view=directory`),
      link("org_chart", "Org Chart", path("org-chart")),
      link("policies", "Policies", path("knowledge")),
    ]);
    if (entityGroup) mySpace.push(entityGroup);
  } else if (hasPeople) {
    mySpace.push(link("people", "People", `${path("people")}?view=directory`));
    mySpace.push(link("org_chart", "Org Chart", path("org-chart")));
  } else if (hasPolicies) {
    mySpace.push(link("policies", "Policies", path("knowledge")));
  }

  const payChildren: NavItem[] = [];
  if (isEmployed && payrollOn && allows(permissions, "payslip.self.view")) {
    payChildren.push(link("my_payslips", "My Payslips", path("payslips")));
  }
  if (payrollOn && allows(permissions, "compensation.self.view")) {
    payChildren.push(link("compensation", "My Compensation", path("compensation")));
  }
  // Own reimbursement is employed self-service. Claim administration stays under Finance.
  if (
    isEmployed &&
    reimbursementsOn &&
    allows(permissions, "reimbursement.self.view", "reimbursement.self.submit")
  ) {
    payChildren.push(link("my_reimbursement", "My Reimbursements", path("my-reimbursement")));
  }
  const payGroup = group("finance_self", "Pay & benefits", payChildren);
  if (isEmployed && payGroup) mySpace.push(payGroup);

  if (isEmployed && rewardsOn && canParticipateInRewards(permissions)) {
    mySpace.push(link("rewards", "Rewards & Recognition", path("rewards")));
  }

  const management: NavItem[] = [];
  if (allows(permissions, "dashboard.view")) {
    management.push(link("overview", "Overview", path("overview")));
  }

  const workforceChildren: NavItem[] = [];
  if (
    allows(
      permissions,
      "structure.view",
      "structure.manage",
      "cost_center.manage",
      "revenue_center.manage",
    )
  ) {
    workforceChildren.push(link("structure", "Entity Structure", path("structure")));
  }
  if (employeesOn && canManagePeople) {
    workforceChildren.push(link("people_ops", "Employees", path("people")));
  }
  if (
    (leaveOn || attendanceOn) &&
    allows(
      permissions,
      "leave.approve",
      "leave.edit",
      "leave.delete",
      "leave.adjust",
      "attendance.approve",
      "attendance.correct",
      "attendance.configure",
      "attendance.view",
      "policies.configure",
    )
  ) {
    const label =
      attendanceOn && leaveOn ? "Leave & Attendance" : attendanceOn ? "Attendance" : "Leave";
    workforceChildren.push(link("leave_ops", label, path("leave")));
  }
  if (
    isModuleEnabled(modules, "leave_by_email") &&
    allows(permissions, "policies.configure", "leave.edit")
  ) {
    workforceChildren.push(
      link("leave_by_email", "Leave by email", `${path("leave")}?tab=leave-by-email`),
    );
  }
  if (
    (leaveOn && allows(permissions, "leave.approve")) ||
    (attendanceOn && allows(permissions, "attendance.approve")) ||
    (employeesOn && allows(permissions, "documents.verify", "people.edit")) ||
    allows(
      permissions,
      "requests.hr.review",
      "requests.finance.review",
      "requests.types.manage",
      "reimbursement.claims.review",
      "exit.acknowledge",
    )
  ) {
    workforceChildren.push(link("approvals", "Approvals", path("approvals")));
  }
  if (
    knowledgeOn &&
    allows(
      permissions,
      "knowledge.upload",
      "knowledge.configure",
      "knowledge.archive",
      "knowledge.compliance",
    )
  ) {
    workforceChildren.push(
      link("management_policies", "Policies", `${path("knowledge")}?view=admin`),
    );
  }
  if (rewardsOn && hasRewardsAdminAccess(permissions)) {
    workforceChildren.push(link("rewards_admin", "Rewards & Recognition", path("rewards-admin")));
  }
  const workforce = group("management", "Management", workforceChildren);
  if (workforce) management.push(workforce);

  const financeChildren: NavItem[] = [];
  if (payrollOn && hasPayrollAccess(permissions)) {
    financeChildren.push(link("payroll_runs", "Payroll", path("payroll-runs")));
  }
  if (payrollOn && hasPayrollLockAccess(permissions)) {
    financeChildren.push(link("payroll_locks", "Payroll Locks", path("payroll-locks")));
  }
  if (payrollOn && hasSalaryAccess(permissions)) {
    financeChildren.push(link("salary", "Salary Structure", path("payroll")));
  }
  if (reimbursementsOn && hasReimbursementOpsAccess(permissions)) {
    financeChildren.push(link("reimbursement", "Reimbursement", path("reimbursement")));
  }
  if (payrollOn && hasForm16Access(permissions)) {
    financeChildren.push(link("form16", "Form 16", path("form16")));
  }
  if (allows(permissions, "cost_center.reports", "revenue_center.reports")) {
    financeChildren.push(link("center_reports", "Cost & Revenue Reports", path("center-reports")));
  }
  const finance = group("finance", "Finance", financeChildren);
  if (finance) management.push(finance);

  const adminChildren: NavItem[] = [];
  if (allows(permissions, "company.read", "company.manage")) {
    adminChildren.push(link("entity", "Entity", path("company")));
  }
  if (accessOn && allows(permissions, "roles.manage")) {
    adminChildren.push(link("access", "Access & Permissions", path("access")));
  }
  if (allows(permissions, "audit.view")) {
    adminChildren.push(link("audit", "Activity Log", path("audit")));
  }
  if (allows(permissions, "settings.manage")) {
    adminChildren.push(link("settings", "Fields and Privacy", path("settings")));
  }
  const admin = group("admin", "Admin", adminChildren);
  if (admin) management.push(admin);
  if (
    knowledgeOn &&
    allows(permissions, "announcements.view") &&
    allows(permissions, "announcements.create")
  ) {
    management.push(link("announcements", "Announcements", path("announcements")));
  }

  const blocks: NavBlock[] = [];
  if (isEmployed) blocks.push({ id: "employee", items: mySpace });
  const canSeeAdminNav =
    workforceChildren.length > 0 ||
    financeChildren.length > 0 ||
    adminChildren.length > 0 ||
    management.length > 0;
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
    if (path.endsWith("/leave")) {
      return new URLSearchParams(search).get("tab") !== "leave-by-email";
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

function EntityOptionLogo({ logoUrl }: { logoUrl?: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  return (
    <span className="workspace-entity-option-icon" aria-hidden>
      {logoUrl && logoUrl !== failedUrl ? (
        <img src={logoUrl} alt="" loading="lazy" onError={() => setFailedUrl(logoUrl)} />
      ) : (
        <Building2 size={16} />
      )}
    </span>
  );
}

export default function OrgShell({
  orgName,
  logoUrl,
  userName,
  userRole,
  permissions = [],
  isEmployed = true,
  rewardsEnabled = false,
  payrollEnabled = false,
  reimbursementsEnabled = false,
  modules,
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
  const [switchingEntity, setSwitchingEntity] = useState(false);
  const { showError } = useAppSnackbar();
  // Dark mode disabled:
  // const [themePref, setThemePref] = useState<ThemePreference>(() => readThemePreference());
  const [logoFailed, setLogoFailed] = useState(false);
  const [confirmSignOut, setConfirmSignOut] = useState(false);
  // const themeResolved = resolvedTheme(themePref);

  useEffect(() => {
    setLogoFailed(false);
  }, [logoUrl]);

  const navBlocks = useMemo(
    () =>
      buildSidebar(
        orgBase,
        permissions,
        isEmployed,
        rewardsEnabled,
        payrollEnabled,
        reimbursementsEnabled,
        modules,
      ),
    [
      orgBase,
      permissions,
      isEmployed,
      rewardsEnabled,
      payrollEnabled,
      reimbursementsEnabled,
      modules,
    ],
  );
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [navFocus, setNavFocus] = useState<string | null>(null);
  const [hoverGroup, setHoverGroup] = useState<string | null>(null);
  const [flyoutBox, setFlyoutBox] = useState({ top: 0, left: 0 });
  const hoverCloseTimer = useRef<number | null>(null);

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
  }, [location.pathname, location.search]);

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

  const activeEntityId = activeMembership(sessionUser)?.organization.id;
  const entityMemberships = switchableEntityMemberships(sessionUser);
  const switchEntity = async (organizationId: string) => {
    if (switchingEntity || organizationId === activeEntityId) return;
    setSwitchingEntity(true);
    try {
      const user = await refreshEntityMemberships();
      const membership = switchableEntityMemberships(user).find(
        (row) => row.organization.id === organizationId,
      );
      if (!membership) {
        showError("You no longer have access to this entity.");
        return;
      }
      const target = homePathForMembership(membership);
      go(target, () => navigate(target));
    } catch (error) {
      showError(error instanceof Error ? error.message : "Could not switch entity.");
    } finally {
      setSwitchingEntity(false);
    }
  };

  const entityMark =
    logoUrl && !logoFailed ? (
      <span className="workspace-org-logo is-lead" aria-hidden>
        <img src={logoUrl} alt="" onError={() => setLogoFailed(true)} />
      </span>
    ) : (
      <span className="workspace-org-mark" aria-hidden title={orgName}>
        {orgName
          .split(/\s+/)
          .filter(Boolean)
          .slice(0, 2)
          .map((part) => part[0]?.toUpperCase() || "")
          .join("") || "ORG"}
      </span>
    );

  // Dark mode toggle disabled:
  // const toggleTheme = () => {
  //   const next: ThemePreference = themeResolved === "dark" ? "light" : "dark";
  //   setThemePref(next);
  //   applyThemePreference(next);
  // };
  // const ThemeGlyph = themeResolved === "dark" ? Sun : Moon;
  const shownName = userName ? shortDisplayName(userName, orgName, userName) : userName;
  const CollapseGlyph = sidebarCollapsed ? ChevronRight : ChevronLeft;

  const toggleSidebar = () => {
    setHoverGroup(null);
    setSidebarCollapsed((current) => {
      const next = !current;
      localStorage.setItem("hrms_sidebar_collapsed", next ? "1" : "0");
      return next;
    });
  };

  const renderLink = (item: NavLinkItem, groupId: string | null, _blockId: NavBlock["id"]) => {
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
          setOpenGroups(groupId ? onlyThisOpen(groupId) : {});
          setHoverGroup(null);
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

  const onlyThisOpen = (groupId: string) => {
    const next: Record<string, boolean> = {};
    for (const block of navBlocks) {
      for (const item of block.items) {
        if (item.kind === "group") next[item.id] = item.id === groupId;
      }
    }
    return next;
  };

  useEffect(() => {
    const activeGroup =
      groups.find((group) => group.id === navFocus && groupIsCurrent(group)) ??
      groups.find(groupIsCurrent);
    if (!activeGroup) return;
    setOpenGroups(onlyThisOpen(activeGroup.id));
    setNavFocus(activeGroup.id);
  }, [location.pathname, location.search, navBlocks, navFocus]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      const element = target instanceof Element ? target : target.parentElement;
      if (element?.closest(".workspace-nav-nest")) return;
      setOpenGroups((currentGroups) =>
        focusedGroupId && currentGroups[focusedGroupId] ? onlyThisOpen(focusedGroupId) : {},
      );
      setHoverGroup(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [focusedGroupId]);

  const hoverNav = () => window.matchMedia("(hover: hover) and (min-width: 961px)").matches;

  const clearHoverCloseTimer = () => {
    if (hoverCloseTimer.current !== null) {
      window.clearTimeout(hoverCloseTimer.current);
      hoverCloseTimer.current = null;
    }
  };

  const scheduleHoverClose = (groupId: string) => {
    clearHoverCloseTimer();
    hoverCloseTimer.current = window.setTimeout(() => {
      setHoverGroup((currentId) => (currentId === groupId ? null : currentId));
      hoverCloseTimer.current = null;
    }, 180);
  };

  useEffect(
    () => () => {
      clearHoverCloseTimer();
    },
    [],
  );

  const renderItem = (
    item: NavItem,
    groupId: string | null = null,
    blockId: NavBlock["id"] = "employee",
  ): ReactNode => {
    if (item.kind === "link") return renderLink(item, groupId, blockId);
    const open = !sidebarCollapsed && Boolean(openGroups[item.id]);
    const current = groupIsCurrent(item);
    const hovering = hoverGroup === item.id;
    const Icon = iconFor(item.id);
    return (
      <div
        key={item.id}
        className={`workspace-nav-nest${open ? " is-open" : ""}${current ? " is-current" : ""}${
          hovering ? " is-hover" : ""
        }`}
        onMouseEnter={(event) => {
          if (!hoverNav() || !sidebarCollapsed) return;
          clearHoverCloseTimer();
          const rect = event.currentTarget.getBoundingClientRect();
          setFlyoutBox({ top: rect.top + rect.height / 2, left: rect.right });
          setHoverGroup(item.id);
        }}
        onMouseLeave={(event) => {
          if (!hoverNav() || !sidebarCollapsed) return;
          const nextTarget = event.relatedTarget;
          // The flyout is positioned outside the rail, but remains a child of
          // this group. Keep it open while the pointer crosses into that child.
          if (nextTarget instanceof Node && event.currentTarget.contains(nextTarget)) return;
          scheduleHoverClose(item.id);
        }}
      >
        <button
          type="button"
          className={`workspace-nav-link workspace-nav-toggle${current ? " is-active" : ""}${
            open || hovering ? " is-open" : ""
          }`}
          aria-expanded={hovering || open}
          aria-haspopup={item.children.length ? "true" : undefined}
          title={item.label}
          onClick={(event) => {
            const nest = event.currentTarget.closest(".workspace-nav-nest");
            if (sidebarCollapsed && nest instanceof HTMLElement) {
              const rect = nest.getBoundingClientRect();
              setFlyoutBox({ top: rect.top + rect.height / 2, left: rect.right });
              setOpenGroups({});
              setHoverGroup(item.id);
              return;
            }
            setHoverGroup(null);
            setOpenGroups((currentGroups) => {
              if (currentGroups[item.id]) return { ...currentGroups, [item.id]: false };
              return current ? onlyThisOpen(item.id) : { ...currentGroups, [item.id]: true };
            });
          }}
        >
          <Icon size={16} strokeWidth={2.15} aria-hidden />
          <span>{item.label}</span>
          <ChevronDown size={14} strokeWidth={2.2} className="workspace-nav-chevron" aria-hidden />
        </button>
        {item.children.length ? (
          <div
            className="workspace-nav-children"
            onMouseEnter={() => {
              if (!hoverNav() || !sidebarCollapsed) return;
              clearHoverCloseTimer();
              setHoverGroup(item.id);
            }}
            onMouseLeave={(event) => {
              if (!hoverNav() || !sidebarCollapsed) return;
              const nextTarget = event.relatedTarget;
              const nest = event.currentTarget.closest(".workspace-nav-nest");
              if (nextTarget instanceof Node && nest?.contains(nextTarget)) return;
              scheduleHoverClose(item.id);
            }}
            style={
              sidebarCollapsed && (hovering || open)
                ? { top: flyoutBox.top, left: flyoutBox.left }
                : undefined
            }
          >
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
          {entityMemberships.length > 1 && activeEntityId ? (
            <Select
              aria-label={"Switch entity, current entity " + orgName}
              className="workspace-entity-switch"
              menuClassName={sidebarCollapsed ? "is-entity-sidebar-collapsed" : undefined}
              disabled={switchingEntity}
              value={activeEntityId}
              onChange={(id) => void switchEntity(id)}
              options={entityMemberships.map((row) => ({
                value: row.organization.id,
                label: row.organization.id === activeEntityId ? orgName : row.organization.name,
                description: roleLabelForMembership(row),
              }))}
              matchTrigger
              // Wider than the sidebar so long legal names wrap to about two lines.
              menuMinWidth={320}
              leadingIcon={entityMark}
              renderLabel={(option) => {
                const selected = option.value === activeEntityId;
                const optionLogo = selected
                  ? logoUrl
                  : membershipByOrganizationId(sessionUser, option.value)?.organization.logoUrl;
                return (
                  <>
                    <EntityOptionLogo logoUrl={optionLogo} />
                    <span className="workspace-entity-option-text">
                      <strong>{option.label}</strong>
                      <small className="workspace-entity-product">Kaarya</small>
                      <small className="workspace-entity-role">{option.description}</small>
                    </span>
                    {selected ? (
                      <Check className="workspace-entity-check" size={16} aria-hidden />
                    ) : null}
                  </>
                );
              }}
            />
          ) : (
            <>
              {entityMark}
              <div className="workspace-brand-copy">
                <strong title={orgName}>{orgName}</strong>
                <span>Kaarya</span>
              </div>
            </>
          )}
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

        <nav
          className="workspace-nav"
          onScroll={() => {
            if (sidebarCollapsed && hoverGroup) setHoverGroup(null);
          }}
        >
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
        <div className="workspace-nav-foot">
          <button
            type="button"
            className="workspace-signout"
            aria-label="Sign out"
            title="Sign out"
            onClick={() => setConfirmSignOut(true)}
          >
            <LogOut size={15} strokeWidth={2.1} aria-hidden />
            <span>Sign out</span>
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
          </div>

          <div className="workspace-topbar-actions">
            {isEmployed &&
            permissions.includes("announcements.view") &&
            (!modules || isModuleEnabled(modules, "knowledge")) ? (
              <AnnouncementCenter />
            ) : null}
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
                aria-label="Open My Profile"
                title={shownName ? `${shownName}${userRole ? ` · ${userRole}` : ""}` : "My Profile"}
                onClick={() => {
                  if (profilePath) go(profilePath, () => navigate(profilePath));
                }}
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
            </div>
          </div>
        </header>

        <main className="workspace-content">{children}</main>
      </div>
      <ConfirmDialog
        open={confirmSignOut}
        title="Sign out?"
        description="Are you sure you want to sign out of your account?"
        confirmLabel="Sign out"
        danger
        onClose={() => setConfirmSignOut(false)}
        onConfirm={() =>
          go("/login", () => {
            logout();
            navigate("/login", { replace: true });
          })
        }
      />
    </div>
  );
}
