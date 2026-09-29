import {
  ArrowUpDown,
  BriefcaseBusiness,
  Building2,
  CheckCircle2,
  Filter,
  CircleDollarSign,
  Layers3,
  Network,
  Wallet,
  UserMinus,
  UserPlus,
  UsersRound,
  X,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  Link,
  Navigate,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { api } from "../lib/api";
import { logout, patchStoredOrg, readUser, workspaceScheme } from "../lib/auth";
import { applyColorScheme } from "../lib/colors";
import { submitHandler } from "../lib/catalog";
import { notifyOrgDataChanged, ORG_DATA_EVENT } from "../lib/org-events";
import { orgPath } from "../lib/paths";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  membershipBySlug,
  rewriteNavRoute,
  SELECT_ENTITY_PATH,
  writeStoredOrganizationId,
} from "../lib/org-routes";
import type { PeopleDirectory, PeopleOptions, OrgSetupProgress, Workspace } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import Select from "../ui/Select";
import { PersonAvatar } from "../ui/PersonAvatar";
import OrgShell from "../ui/OrgShell";
import OrgAccessPage from "./OrgAccessPage";
import OrgAuditPage from "./OrgAuditPage";
import OrgCompanyPage from "./OrgCompanyPage";
import OrgCompleteProfilePage from "./OrgCompleteProfilePage";
import OrgEmployeePage from "./OrgEmployeePage";
import OrgMySpacePage from "./OrgMySpacePage";
import OrgOverviewPage from "./OrgOverviewPage";
import OrgProfilePage from "./OrgProfilePage";
import OrgPoliciesPage from "./OrgPoliciesPage";
import OrgLeaveOpsPage from "./OrgLeaveOpsPage";
import OrgAttendancePage from "./OrgAttendancePage";
import OrgLeaveAttendanceOverviewPage from "./OrgLeaveAttendanceOverviewPage";
import OrgMyAttendancePage from "./OrgMyAttendancePage";
import OrgSettingsPage from "./OrgSettingsPage";
import OrgKnowledgePage from "./OrgKnowledgePage";
import LoadingMark from "../ui/LoadingMark";
import TypingLoader from "../ui/TypingLoader";
import { personDisplayName } from "../lib/display-name";
import NotFoundPage from "./NotFoundPage";

const OrgDepartmentsPage = lazy(() => import("./OrgDepartmentsPage"));
const OrgJobRolesPage = lazy(() => import("./OrgJobRolesPage"));
const OrgLevelsPage = lazy(() => import("./OrgLevelsPage"));
const OrgEmployeeTypesPage = lazy(() => import("./OrgEmployeeTypesPage"));
const OrgCostCentersPage = lazy(() => import("./OrgCostCentersPage"));
const OrgRevenueCentersPage = lazy(() => import("./OrgRevenueCentersPage"));
const OrgCompliancePage = lazy(() => import("./OrgCompliancePage"));
const OrgExitManagementPage = lazy(() => import("./OrgExitManagementPage"));
const OrgSalaryStructurePage = lazy(() => import("./OrgSalaryStructurePage"));
const OrgMyCompensationPage = lazy(() => import("./OrgMyCompensationPage"));
const OrgReimbursementPage = lazy(() => import("./OrgReimbursementPage"));
const OrgMyReimbursementPage = lazy(() => import("./OrgMyReimbursementPage"));
const OrgVoluntaryExitPage = lazy(() => import("./OrgVoluntaryExitPage"));
/** Exit / resignation surfaces live under People (ops) and My Space (employees). */
const EXIT_UI_ENABLED = true;

const KNOWN_SECTIONS = new Set([
  "home",
  "profile",
  "compensation",
  "my-reimbursement",
  "reimbursement",
  "complete-profile",
  "overview",
  "access",
  "audit",
  "leave",
  "attendance",
  "my-leave",
  "my-attendance",
  "time-leave",
  "approvals",
  "payroll",
  "compliance",
  "knowledge",
  "announcements",
  "company",
  "settings",
  "structure",
  "people",
  "tools",
  "exit",
]);

const SECTION_PERMISSION: Record<string, string> = {
  company: "company.read",
  structure: "structure.view",
  people: "people.read",
  access: "roles.manage",
  audit: "audit.view",
  settings: "settings.manage",
  overview: "dashboard.view",
  leave: "leave.view",
  attendance: "attendance.view",
  payroll: "compensation.view",
  knowledge: "knowledge.view",
  announcements: "announcements.view",
};

const can = (permissions: string[] | undefined, permission: string) =>
  Boolean(permissions?.includes(permission));

const canOpenPeopleDirectory = (permissions: string[] | undefined) =>
  can(permissions, "people.read") ||
  can(permissions, "people.invite") ||
  can(permissions, "people.edit") ||
  can(permissions, "people.reveal_sensitive");

export default function OrgHomePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { orgSlug: urlSlug } = useParams<{ orgSlug: string }>();
  const user = readUser();
  const membership = membershipBySlug(user, urlSlug);
  const slug = membership?.organization.slug || urlSlug || "";
  const rest = slug ? location.pathname.replace(new RegExp(`^/${slug}/?`), "") : "";
  const parts = rest ? rest.split("/").filter(Boolean) : [];
  const section = parts[0] || "home";
  const inviteId = section === "people" && parts[1] === "invite" ? parts[2] : undefined;
  const personId = section === "people" && parts[1] && parts[1] !== "invite" ? parts[1] : undefined;
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const { showError } = useAppSnackbar();
  const [accessDirty, setAccessDirty] = useState(false);
  const [profileDirty, setProfileDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | undefined>(undefined);
  const orgId = membership?.organization.id ?? "";
  const showErrorRef = useRef(showError);
  showErrorRef.current = showError;

  const loadWorkspace = async () => {
    const body = await api<{ success: true; data: Workspace }>("/api/org/workspace");
    setWorkspace(body.data);
    applyColorScheme(body.data.organization.colorScheme);
    return body.data;
  };

  useEffect(() => {
    if (!orgId) {
      setWorkspaceLoading(false);
      return;
    }
    writeStoredOrganizationId(orgId);
    const current = readUser();
    const active = membershipBySlug(current, urlSlug);
    const scheme = active?.organization.colorScheme || workspaceScheme(current);
    if (scheme) {
      applyColorScheme(scheme);
    }
    setWorkspaceLoading(true);
    void loadWorkspace()
      .catch((err) =>
        showErrorRef.current(err instanceof Error ? err.message : "Could not load workspace."),
      )
      .finally(() => setWorkspaceLoading(false));
  }, [orgId, urlSlug]);

  useEffect(() => {
    const onOrgData = () => {
      void loadWorkspace().catch(() => {
        /* keep current workspace if a background refresh fails */
      });
    };
    window.addEventListener(ORG_DATA_EVENT, onOrgData);
    return () => window.removeEventListener(ORG_DATA_EVENT, onOrgData);
  }, []);

  const allowNav = useCallback(
    (to: string) => {
      if (section === "access" && accessDirty && to !== location.pathname) {
        setPendingLeave(to);
        return false;
      }
      if (section === "profile" && profileDirty && to !== location.pathname) {
        setPendingLeave(to);
        return false;
      }
      return true;
    },
    [accessDirty, location.pathname, profileDirty, section],
  );

  const navTo = (path: string) => orgPath(slug, path);

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (!membership) {
    return (
      <NotFoundPage homeTo={(user.memberships?.length ?? 0) > 1 ? SELECT_ENTITY_PATH : "/login"} />
    );
  }

  if (workspaceLoading && !workspace) {
    return <LoadingMark label="Loading workspace…" fullPage showText />;
  }

  if (!workspace) {
    return <LoadingMark label="Could not load workspace" fullPage showText />;
  }

  const permissions = workspace.permissions;
  const needed = SECTION_PERMISSION[section];

  const canOpenCompany = can(permissions, "company.read") || can(permissions, "company.manage");
  const canOpenStructure =
    can(permissions, "structure.view") || can(permissions, "structure.manage");
  const canOpenReimbursement =
    can(permissions, "reimbursement.categories.manage") ||
    can(permissions, "reimbursement.claims.review") ||
    can(permissions, "reimbursement.claims.finance_approve") ||
    can(permissions, "reimbursement.disbursement.manage") ||
    can(permissions, "reimbursement.reports.view");
  if (section === "tools") {
    return <Navigate to={navTo("access")} replace />;
  }
  if (section === "company" && !canOpenCompany) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "structure" && !canOpenStructure) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "people" && !canOpenPeopleDirectory(permissions)) {
    return <Navigate to={navTo("")} replace />;
  }
  const canOpenKnowledge =
    can(permissions, "knowledge.view") ||
    can(permissions, "announcements.view") ||
    can(permissions, "people.read");
  const canOpenAnnouncements = can(permissions, "announcements.view");
  if (section === "knowledge" && !canOpenKnowledge) {
    return <Navigate to={navTo("")} replace />;
  }
  const canOpenPayroll =
    can(permissions, "compensation.view") ||
    can(permissions, "compensation.assign") ||
    can(permissions, "compensation.components.manage") ||
    can(permissions, "compensation.templates.manage");
  if (section === "payroll" && !canOpenPayroll) {
    return <Navigate to={navTo("")} replace />;
  }
  const canOpenCompliance =
    can(permissions, "legal_entity.manage") ||
    can(permissions, "statutory_scheme.manage") ||
    can(permissions, "statutory_rate.manage") ||
    can(permissions, "filing_requirement.manage") ||
    can(permissions, "filing_status.track");
  if (section === "compliance" && !canOpenCompliance) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "announcements" && !canOpenAnnouncements) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "reimbursement" && !canOpenReimbursement) {
    return <Navigate to={navTo("")} replace />;
  }
  if (
    section !== "company" &&
    section !== "structure" &&
    section !== "people" &&
    section !== "profile" &&
    section !== "knowledge" &&
    section !== "payroll" &&
    section !== "compensation" &&
    section !== "reimbursement" &&
    section !== "my-reimbursement" &&
    section !== "compliance" &&
    section !== "announcements" &&
    section !== "leave" &&
    section !== "time-leave" &&
    section !== "approvals" &&
    needed &&
    !can(permissions, needed)
  ) {
    return <Navigate to={navTo("")} replace />;
  }
  const needsPersonalProfile =
    workspace.isEmployed !== false &&
    (workspace.personalProfileComplete === false || workspace.profileComplete === false);
  // Org admins keep operating the entity; they still complete personal details in Profile.
  // Everyone else is gated the same way as a newly joined employee.
  if (needsPersonalProfile && workspace.role !== "org_admin") {
    if (section !== "complete-profile" && section !== "profile") {
      return <Navigate to={navTo("complete-profile")} replace />;
    }
  }
  if (section === "complete-profile" && (workspace.role === "org_admin" || !needsPersonalProfile)) {
    return <Navigate to={navTo("")} replace />;
  }
  // First-login profile setup uses a focused full-page layout (no workspace chrome).
  if (section === "complete-profile") {
    return (
      <OrgCompleteProfilePage
        orgName={
          workspace.organization.name || user?.memberships?.[0]?.organization.name || "Karya"
        }
      />
    );
  }

  const org = workspace.organization;
  const navRoot = workspace.access?.navigation || [];
  const mySpaceNode = navRoot.find((item) => item.id === "my_space");
  const extraNav = [
    ...(mySpaceNode?.children ?? []).map((child) => ({
      id: child.id,
      to: rewriteNavRoute(slug, child.to),
      name: child.name,
    })),
    ...navRoot
      .filter((item) => item.id !== "my_space")
      .flatMap((item) =>
        item.children?.length
          ? item.children.map((child) => ({
              id: child.id,
              to: rewriteNavRoute(slug, child.to),
              name: child.name,
            }))
          : [{ id: item.id, to: rewriteNavRoute(slug, item.to), name: item.name }],
      ),
  ].filter((item, index, all) => {
    const hasPeopleDirectory = all.some((row) => row.id === "people_directory");
    const pathOnly = item.to.split("?")[0] ?? item.to;
    return (
      item.id !== "tools_config" &&
      item.id !== "exit_management" &&
      item.id !== "voluntary_exit" &&
      item.id !== "my_leave" &&
      item.id !== "approvals" &&
      !(item.id === "team_attendance" && all.some((row) => row.id === "leave_management")) &&
      !item.to.endsWith("/tools") &&
      !(hasPeopleDirectory && (item.id === "exit_management" || item.id === "voluntary_exit")) &&
      all.findIndex((row) => (row.to.split("?")[0] ?? row.to) === pathOnly) === index
    );
  });
  const mySpace = {
    id: "my_space",
    name: "Dashboard",
    to: navTo(""),
    locked: true as const,
    children: extraNav,
  };

  const resolvedUserName = user
    ? personDisplayName(
        user.firstName,
        user.lastName,
        org?.name || user.memberships?.[0]?.organization.name,
        displayName || user.email,
      )
    : displayName;

  // Flat My Space nav when the member has no ops/admin powers.
  // Prefer an access-catalog employee/ops flag if that lands later.
  const isHrAdmin =
    workspace.role === "hr" || /hr\s*admin/i.test(workspace.access?.roleDetail?.name ?? "");

  const isEmployeeNav =
    workspace.role !== "org_admin" &&
    !permissions.some((permission) =>
      [
        "leave.approve",
        "leave.edit",
        "leave.adjust",
        "leave.delete",
        "people.invite",
        "people.edit",
        "structure.manage",
        "company.manage",
        "roles.manage",
        "audit.view",
        "policies.configure",
        "attendance.configure",
        "attendance.approve",
      ].includes(permission),
    );

  return (
    <OrgShell
      orgName={org.name || user?.memberships?.[0]?.organization.name || "Entity"}
      logoUrl={org.logoUrl}
      userName={resolvedUserName}
      userRole={
        membership?.accessMode === "organization_superadmin"
          ? "Organization Superadmin"
          : workspace.access?.roleDetail?.name || workspace.role
      }
      mySpace={mySpace}
      orgBase={navTo("")}
      profilePath={navTo("profile")}
      employeeNav={isEmployeeNav}
      hideAdminNav={isHrAdmin}
      onNavigate={allowNav}
    >
      {section === "home" ? <OrgMySpacePage workspace={workspace} /> : null}
      {section === "profile" ? (
        <OrgProfilePage
          roleName={workspace.access?.roleDetail?.name || workspace.role}
          permissions={permissions}
          onUserNameChange={setDisplayName}
          onDirtyChange={setProfileDirty}
        />
      ) : null}
      {section === "compensation" ? (
        <Suspense fallback={<LoadingMark label="Loading compensation" />}>
          <OrgMyCompensationPage />
        </Suspense>
      ) : null}
      {section === "my-reimbursement" ? (
        <Suspense fallback={<LoadingMark label="Loading reimbursement" />}>
          <OrgMyReimbursementPage />
        </Suspense>
      ) : null}
      {section === "overview" ? <OrgOverviewPage workspace={workspace} /> : null}
      {section === "access" ? (
        <OrgAccessPage permissions={permissions} onDirtyChange={setAccessDirty} />
      ) : null}
      {section === "audit" ? <OrgAuditPage permissions={permissions} /> : null}
      {section === "leave" ? (
        <LeaveSection
          permissions={permissions}
          isEmployed={workspace.isEmployed !== false}
          orgSlug={slug}
          isAdmin={workspace.role === "org_admin" || isHrAdmin}
        />
      ) : null}
      {section === "my-leave" ? (
        <Navigate to={`${navTo("time-leave")}?pane=requests`} replace />
      ) : null}
      {section === "my-attendance" ? (
        <Navigate
          to={`${navTo("time-leave")}?pane=${
            new URLSearchParams(location.search).get("pane") === "requests"
              ? "requests"
              : "attendance"
          }`}
          replace
        />
      ) : null}
      {section === "time-leave" ? (
        workspace.isEmployed !== false ? (
          <OrgMyAttendancePage
            permissions={permissions}
            isEmployed
            initialPane={
              new URLSearchParams(location.search).get("pane") === "requests"
                ? "requests"
                : "attendance"
            }
          />
        ) : (
          <Navigate to={navTo("")} replace />
        )
      ) : null}
      {section === "approvals" ? <Navigate to={navTo("leave")} replace /> : null}
      {section === "knowledge" ? (
        <OrgKnowledgePage
          permissions={permissions}
          isEmployed={workspace.isEmployed !== false}
          surface="policies"
          actor={{
            name: resolvedUserName || user?.email || "You",
            role: workspace.access?.roleDetail?.name || workspace.role || "Member",
            entityName: org.name || user?.memberships?.[0]?.organization.name || "Entity",
          }}
        />
      ) : null}
      {section === "announcements" ? (
        <OrgKnowledgePage
          permissions={permissions}
          isEmployed={workspace.isEmployed !== false}
          surface="announcements"
        />
      ) : null}
      {section === "payroll" ? (
        <Suspense fallback={<LoadingMark label="Loading salary structure" />}>
          <OrgSalaryStructurePage permissions={permissions} />
        </Suspense>
      ) : null}
      {section === "reimbursement" ? (
        <Suspense fallback={<LoadingMark label="Loading reimbursement" />}>
          <OrgReimbursementPage permissions={permissions} />
        </Suspense>
      ) : null}
      {section === "attendance" ? (
        <OrgAttendancePage
          permissions={permissions}
          isEmployed={workspace.isEmployed !== false}
          initialTab="team"
          opsOnly
          onOpenLeave={
            can(permissions, "leave.view") ||
            can(permissions, "leave.create") ||
            can(permissions, "leave.approve") ||
            can(permissions, "leave.edit") ||
            can(permissions, "policies.configure")
              ? () => navigate(navTo("leave"))
              : undefined
          }
        />
      ) : null}
      {section === "compliance" ? (
        <Suspense fallback={<TypingLoader label="Loading compliance…" />}>
          <OrgCompliancePage permissions={permissions} />
        </Suspense>
      ) : null}
      {section === "company" ? (
        <OrgCompanyPage
          permissions={permissions}
          organization={workspace.organization}
          onOrganizationChange={(organization) =>
            setWorkspace((current) => (current ? { ...current, organization } : current))
          }
          onBrandChange={(brand) => {
            patchStoredOrg({ name: brand.name, logoUrl: brand.logoUrl });
            setWorkspace((current) =>
              current
                ? {
                    ...current,
                    organization: {
                      ...current.organization,
                      name: brand.name,
                      logoUrl: brand.logoUrl,
                    },
                  }
                : current,
            );
          }}
        />
      ) : null}
      {section === "settings" ? (
        <OrgSettingsPage
          organization={workspace.organization}
          permissions={permissions}
          onOrganizationChange={(organization) =>
            setWorkspace((current) => (current ? { ...current, organization } : current))
          }
        />
      ) : null}
      {section === "structure" ? <StructureTab permissions={permissions} /> : null}
      {section === "people" && !personId && !inviteId ? (
        <PeopleTab orgSlug={slug} permissions={permissions} employeeView={isEmployeeNav} />
      ) : null}
      {section === "people" && (personId || inviteId) ? (
        can(permissions, "people.read") || inviteId ? (
          <div className="employee-route-page" role="presentation">
            <OrgEmployeePage
              personId={personId}
              inviteId={inviteId}
              permissions={permissions}
              onClose={() => navigate(navTo("people"))}
            />
          </div>
        ) : (
          <Navigate to={navTo("people")} replace />
        )
      ) : null}
      {section === "exit" ? (
        EXIT_UI_ENABLED ? (
          <Suspense fallback={<TypingLoader label="Loading exit…" />}>
            <OrgVoluntaryExitPage />
          </Suspense>
        ) : (
          <Navigate to={navTo("people")} replace />
        )
      ) : null}
      {!KNOWN_SECTIONS.has(section) ? <NotFoundPage homeTo={navTo("")} /> : null}
      {pendingLeave ? (
        <div className="guide-overlay" role="presentation">
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="access-leave-title"
          >
            <div className="guide-modal-head">
              <h2 id="access-leave-title">Unsaved changes</h2>
            </div>
            <p>You have unsaved changes. Are you sure you want to leave?</p>
            <div className="row-actions">
              <Button type="button" onClick={() => setPendingLeave(null)}>
                Continue Editing
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  const to = pendingLeave;
                  setPendingLeave(null);
                  setAccessDirty(false);
                  setProfileDirty(false);
                  if (to === "/login" || to === "/") {
                    logout();
                    navigate("/login", { replace: true });
                    return;
                  }
                  if (to) {
                    navigate(to);
                  }
                }}
              >
                Discard Changes
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </OrgShell>
  );
}

const STRUCTURE_TABS = [
  { id: "departments", label: "Departments", icon: Building2 },
  { id: "titles", label: "Job titles", icon: BriefcaseBusiness },
  { id: "levels", label: "Levels", icon: Layers3 },
  { id: "employeeTypes", label: "Employee types", icon: UsersRound },
  { id: "costCenters", label: "Cost centers", icon: Wallet },
  { id: "revenueCenters", label: "Revenue centers", icon: CircleDollarSign },
] as const;

type StructurePane = (typeof STRUCTURE_TABS)[number]["id"];

const structureTabVisible = (id: StructurePane, permissions: string[]) => {
  if (id === "costCenters") {
    return (
      permissions.includes("cost_center.manage") ||
      permissions.includes("cost_center.reports") ||
      permissions.includes("structure.view")
    );
  }
  if (id === "revenueCenters") {
    return (
      permissions.includes("revenue_center.manage") ||
      permissions.includes("revenue_center.reports") ||
      permissions.includes("structure.view")
    );
  }
  return true;
};

function LeaveSection({
  permissions,
  isEmployed = true,
  orgSlug,
  isAdmin = false,
}: {
  permissions: string[];
  isEmployed?: boolean;
  orgSlug: string;
  isAdmin?: boolean;
}) {
  const effectivePermissions = isAdmin
    ? [
        ...new Set([
          ...permissions,
          "leave.view",
          "leave.approve",
          "leave.edit",
          "leave.adjust",
          "leave.create",
          "leave.export",
          "attendance.view",
          "attendance.approve",
          "attendance.correct",
          "attendance.configure",
          "policies.configure",
        ]),
      ]
    : permissions;
  const canOverview =
    effectivePermissions.includes("leave.view") ||
    effectivePermissions.includes("leave.approve") ||
    effectivePermissions.includes("attendance.view");
  const canApprovals =
    effectivePermissions.includes("leave.approve") ||
    effectivePermissions.includes("attendance.approve");
  const canTeamLeave =
    effectivePermissions.includes("leave.view") || effectivePermissions.includes("leave.approve");
  const canTeamAttendance =
    effectivePermissions.includes("attendance.view") ||
    effectivePermissions.includes("attendance.approve") ||
    effectivePermissions.includes("attendance.correct");
  const canPolicies =
    effectivePermissions.includes("leave.edit") ||
    effectivePermissions.includes("policies.configure") ||
    effectivePermissions.includes("leave.view");
  const canPersonal =
    isEmployed &&
    (permissions.includes("leave.create") ||
      permissions.includes("leave.view") ||
      permissions.includes("attendance.view") ||
      permissions.includes("attendance.create"));

  type OpsTab = "overview" | "approvals" | "team-leave" | "team-attendance" | "policies";
  const tabs: Array<{ id: OpsTab; label: string; show: boolean }> = [
    { id: "overview", label: "Overview", show: canOverview },
    { id: "approvals", label: "Approvals", show: canApprovals },
    { id: "team-leave", label: "Leave", show: canTeamLeave },
    { id: "team-attendance", label: "Attendance", show: canTeamAttendance },
    { id: "policies", label: "Leave and holidays", show: canPolicies },
  ];
  const visible = tabs.filter((item) => item.show);
  const [tab, setTab] = useState<OpsTab>(visible[0]?.id ?? "overview");

  if (!visible.length) {
    if (canPersonal) {
      return <Navigate to={orgPath(orgSlug, "time-leave")} replace />;
    }
    return (
      <div className="callout" role="status">
        <strong>No leave & attendance access</strong>
        <p>You do not have permission to manage leave and attendance yet.</p>
      </div>
    );
  }

  return (
    <div className="org-stack org-stack-compact">
      <header className="la-page-head">
        <div>
          <h1>Leave & Attendance</h1>
          <p className="lede">Review leave, attendance, approvals, and holidays for your entity.</p>
        </div>
      </header>
      <div className="la-subnav" role="tablist" aria-label="Leave and attendance">
        {visible.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={`la-subnav-btn${tab === item.id ? " is-active" : ""}`}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      {tab === "overview" && canOverview ? (
        <OrgLeaveAttendanceOverviewPage permissions={effectivePermissions} />
      ) : null}
      {tab === "approvals" && canApprovals ? (
        <OrgLeaveOpsPage
          permissions={effectivePermissions}
          mode="approvals"
          isEmployed={isEmployed}
        />
      ) : null}
      {tab === "team-leave" && canTeamLeave ? (
        <OrgLeaveOpsPage permissions={effectivePermissions} mode="team" isEmployed={isEmployed} />
      ) : null}
      {tab === "team-attendance" && canTeamAttendance ? (
        <OrgAttendancePage
          permissions={effectivePermissions}
          isEmployed={isEmployed}
          initialTab="team"
          opsOnly
        />
      ) : null}
      {tab === "policies" && canPolicies ? (
        <OrgPoliciesPage permissions={effectivePermissions} view="leaves-holidays" embedded />
      ) : null}
    </div>
  );
}

function StructureTab({ permissions }: { permissions: string[] }) {
  const visibleTabs = STRUCTURE_TABS.filter((item) => structureTabVisible(item.id, permissions));
  const [pane, setPane] = useState<StructurePane>(() => visibleTabs[0]?.id ?? "departments");

  return (
    <div className="org-stack structure-page">
      <header className="structure-hero">
        <div className="structure-hero-icon" aria-hidden>
          <Network size={20} strokeWidth={2} />
        </div>
        <div className="structure-hero-copy">
          <h1>Entity structure</h1>
          <p>
            Define departments, job titles, and employment details used to manage and onboard
            employees.
          </p>
        </div>
      </header>

      <section className="card structure-card">
        <div className="structure-tabs" role="tablist" aria-label="Entity structure sections">
          {" "}
          {visibleTabs.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={pane === item.id}
                className={`structure-tab${pane === item.id ? " is-active" : ""}`}
                onClick={() => setPane(item.id)}
              >
                <Icon size={16} strokeWidth={2} aria-hidden />
                {item.label}
              </button>
            );
          })}
        </div>

        <div className="structure-pane">
          <Suspense fallback={<LoadingMark label="Loading structure" />}>
            {pane === "departments" ? (
              <OrgDepartmentsPage permissions={permissions} onChanged={notifyOrgDataChanged} />
            ) : null}
            {pane === "titles" ? (
              <OrgJobRolesPage
                permissions={permissions}
                onConfigureDepartments={() => setPane("departments")}
                onChanged={notifyOrgDataChanged}
              />
            ) : null}
            {pane === "levels" ? (
              <OrgLevelsPage permissions={permissions} onChanged={notifyOrgDataChanged} />
            ) : null}
            {pane === "employeeTypes" ? (
              <OrgEmployeeTypesPage permissions={permissions} onChanged={notifyOrgDataChanged} />
            ) : null}
            {pane === "costCenters" ? (
              <OrgCostCentersPage permissions={permissions} onChanged={notifyOrgDataChanged} />
            ) : null}
            {pane === "revenueCenters" ? (
              <OrgRevenueCentersPage permissions={permissions} onChanged={notifyOrgDataChanged} />
            ) : null}
          </Suspense>
        </div>
      </section>
    </div>
  );
}

type PeopleRoster = "onboarded" | "onboarding" | "offboarding" | "offboarded";
type PeopleModuleTab = "employees" | "exit";

const parsePeopleRoster = (value: string | null): PeopleRoster => {
  if (value === "deactivated" || value === "offboarded") return "offboarded";
  if (value === "onboarding") return "onboarding";
  if (value === "offboarding") return "offboarding";
  return "onboarded";
};

const formatPeopleDate = (value: string) => {
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

function PeopleTab({
  orgSlug,
  permissions,
  employeeView,
}: {
  orgSlug: string;
  permissions: string[];
  employeeView: boolean;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [searchParams, setSearchParams] = useSearchParams();
  const canInvite = permissions.includes("people.invite");
  const canManagePeople =
    canInvite ||
    permissions.includes("people.edit") ||
    permissions.includes("people.reveal_sensitive");
  const canViewEmployeeDetail = permissions.includes("people.read") && !employeeView;
  const canViewExit = EXIT_UI_ENABLED && permissions.includes("exit.view");
  const canCreateOffboard = EXIT_UI_ENABLED && permissions.includes("exit.create_offboarding");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [inviteSuccess, setInviteSuccess] = useState<{
    mode: "invited" | "employed";
    id: string;
    email: string;
    firstName: string;
    lastName: string;
    employeeNumber: string;
    department: string | null;
    roleName: string;
  } | null>(null);
  const [highlightInviteId, setHighlightInviteId] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [employeeNumber, setEmployeeNumber] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [employmentType, setEmploymentType] = useState("User");
  const [salaryGradeId, setSalaryGradeId] = useState("");
  const [inviteErrors, setInviteErrors] = useState<Record<string, string>>({});
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [people, setPeople] = useState<PeopleDirectory | null>(null);
  const [profileCompletionById, setProfileCompletionById] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [inviteReady, setInviteReady] = useState<boolean | null>(null);
  const [search, setSearch] = useState(() => searchParams.get("search") ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(() =>
    (searchParams.get("search") ?? "").trim(),
  );
  const [departmentFilter, setDepartmentFilter] = useState(
    () => searchParams.get("departmentId") ?? "",
  );
  const [designationFilter, setDesignationFilter] = useState(
    () => searchParams.get("designationId") ?? "",
  );
  const [statusFilter, setStatusFilter] = useState(
    () => searchParams.get("employmentStatus") ?? "",
  );
  const [employmentTypeFilter, setEmploymentTypeFilter] = useState(
    () => searchParams.get("employmentType") ?? "",
  );
  const [sortBy, setSortBy] = useState(() => searchParams.get("sortBy") ?? "name");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(() =>
    searchParams.get("sortOrder") === "desc" ? "desc" : "asc",
  );
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [page, setPage] = useState(() =>
    Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1),
  );
  const [roster, setRoster] = useState<PeopleRoster>(() =>
    canManagePeople ? parsePeopleRoster(searchParams.get("roster")) : "onboarded",
  );
  const [filtersOpen, setFiltersOpen] = useState(() =>
    Boolean(
      searchParams.get("departmentId") ||
      searchParams.get("employmentType") ||
      searchParams.get("designationId") ||
      searchParams.get("employmentStatus"),
    ),
  );
  const [moduleTab, setModuleTab] = useState<PeopleModuleTab>(() => {
    if (!canViewExit) return "employees";
    if (searchParams.get("tab") === "exit") return "exit";
    const rosterParam = searchParams.get("roster");
    if (
      rosterParam === "offboarding" ||
      rosterParam === "offboarded" ||
      rosterParam === "deactivated"
    ) {
      return "exit";
    }
    return "employees";
  });
  const [exitRoster, setExitRoster] = useState<"cases" | "offboarding" | "offboarded">(() => {
    const rosterParam = searchParams.get("roster");
    if (rosterParam === "offboarded" || rosterParam === "deactivated") return "offboarded";
    if (rosterParam === "offboarding") return "offboarding";
    return "cases";
  });
  const [exitCaseId, setExitCaseId] = useState(() => searchParams.get("caseId") ?? "");
  const [offboardAction, setOffboardAction] = useState(
    () => searchParams.get("action") === "offboard",
  );
  const [offboardMembershipId, setOffboardMembershipId] = useState(
    () => searchParams.get("membershipId") ?? "",
  );
  const [directoryScope, setDirectoryScope] = useState<string | null>(null);
  const activeRequestId = useRef(0);

  useEffect(() => {
    if (search.trim() === debouncedSearch) return;
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search, debouncedSearch]);

  useEffect(() => {
    if (!canManagePeople && roster !== "onboarded") {
      setRoster("onboarded");
      setPage(1);
    }
  }, [canManagePeople, roster]);

  useEffect(() => {
    if (roster === "offboarding" || roster === "offboarded") {
      if (canViewExit) {
        setExitRoster(roster);
        setModuleTab("exit");
      }
      setRoster("onboarded");
      setPage(1);
    }
  }, [roster, canViewExit]);

  const hasActiveFilters = Boolean(
    departmentFilter || employmentTypeFilter || designationFilter || statusFilter || search.trim(),
  );

  const clearDirectoryFilters = () => {
    setPage(1);
    setSearch("");
    setDebouncedSearch("");
    setDepartmentFilter("");
    setDesignationFilter("");
    setStatusFilter("");
    setEmploymentTypeFilter("");
  };

  useEffect(() => {
    if (!canViewExit) return;
    if (searchParams.get("tab") !== "exit") return;
    setModuleTab("exit");
    setExitCaseId(searchParams.get("caseId") ?? "");
    setOffboardAction(searchParams.get("action") === "offboard");
    setOffboardMembershipId(searchParams.get("membershipId") ?? "");
  }, [searchParams, canViewExit]);

  useEffect(() => {
    const next = new URLSearchParams();
    if (moduleTab === "exit") {
      next.set("tab", "exit");
      if (exitCaseId) next.set("caseId", exitCaseId);
      if (offboardAction) next.set("action", "offboard");
      if (offboardMembershipId) next.set("membershipId", offboardMembershipId);
      if (exitRoster === "offboarding" || exitRoster === "offboarded") {
        next.set("roster", exitRoster);
      }
    } else {
      if (debouncedSearch) next.set("search", debouncedSearch);
      if (departmentFilter) next.set("departmentId", departmentFilter);
      if (designationFilter) next.set("designationId", designationFilter);
      if (statusFilter && roster === "onboarded") next.set("employmentStatus", statusFilter);
      if (employmentTypeFilter && roster !== "onboarding") {
        next.set("employmentType", employmentTypeFilter);
      }
      if (sortBy !== "name") next.set("sortBy", sortBy);
      if (sortOrder !== "asc") next.set("sortOrder", sortOrder);
      if (roster !== "onboarded") next.set("roster", roster);
      if (page > 1) next.set("page", String(page));
    }
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [
    moduleTab,
    exitCaseId,
    offboardAction,
    offboardMembershipId,
    exitRoster,
    debouncedSearch,
    departmentFilter,
    designationFilter,
    statusFilter,
    employmentTypeFilter,
    sortBy,
    sortOrder,
    page,
    roster,
    searchParams,
    setSearchParams,
  ]);

  const closeInviteModal = () => {
    if (inviting) {
      return;
    }
    setInviteOpen(false);
    setInviteSuccess(null);
  };

  const loadMetadata = async () => {
    try {
      const [optionsBody, setupBody] = await Promise.all([
        api<{ success: true; data: PeopleOptions }>("/api/org/employees/options"),
        canInvite
          ? api<{ success: true; data: OrgSetupProgress }>("/api/org/setup-progress")
          : Promise.resolve(null),
      ]);
      setOptions(optionsBody.data);
      if (setupBody) {
        setInviteReady(true);
      } else {
        setInviteReady(null);
      }
      if (!departmentId && optionsBody.data.departments[0]) {
        setDepartmentId(optionsBody.data.departments[0].id);
      }
      const rolesInDept = optionsBody.data.designations.find(
        (row) => row.departmentId === (departmentId || optionsBody.data.departments[0]?.id),
      );
      if (!designationId && rolesInDept) {
        setDesignationId(rolesInDept.id);
      }
      if (optionsBody.data.employeeTypes?.length) {
        const def = optionsBody.data.employeeTypes.find((t) => t.isDefault);
        if (def) {
          setEmploymentType((curr) => (!curr || curr === "User" ? def.name : curr));
        }
      }
    } catch {
      // Background options/progress fetch failure is non-blocking
    }
  };

  useEffect(() => {
    void loadMetadata();
  }, []);

  const load = async () => {
    const requestId = ++activeRequestId.current;
    const params = new URLSearchParams();
    if (debouncedSearch) params.set("search", debouncedSearch);
    if (departmentFilter) params.set("departmentId", departmentFilter);
    if (designationFilter) params.set("designationId", designationFilter);
    if (statusFilter && roster === "onboarded") params.set("employmentStatus", statusFilter);
    if (employmentTypeFilter && roster !== "onboarding") {
      params.set("employmentType", employmentTypeFilter);
    }
    params.set("sortBy", sortBy === "designation" ? "name" : sortBy);
    params.set("sortOrder", sortOrder);
    params.set("roster", roster);
    params.set("page", String(page));
    params.set("perPage", "20");
    const query = params.toString();

    try {
      const peopleBody = await api<{ success: true; data: PeopleDirectory }>(
        `/api/org/employees${query ? `?${query}` : ""}`,
      );
      if (requestId !== activeRequestId.current) {
        return;
      }
      setPeople(peopleBody.data);
      setProfileCompletionById(
        Object.fromEntries([
          ...peopleBody.data.members.map((member) => [member.id, member.profileCompletion ?? 0]),
          ...peopleBody.data.pendingInvites.map((invite) => [
            invite.id,
            invite.profileCompletion ?? 0,
          ]),
        ]),
      );
      setDirectoryScope(peopleBody.data.directoryScope ?? null);
    } catch (err) {
      if (requestId !== activeRequestId.current) {
        return;
      }
      throw err;
    }
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    void load()
      .catch((err) => {
        if (!active) return;
        showError(err instanceof Error ? err.message : "Could not load people.");
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [
    showError,
    debouncedSearch,
    departmentFilter,
    designationFilter,
    statusFilter,
    employmentTypeFilter,
    sortBy,
    sortOrder,
    page,
    roster,
  ]);

  useEffect(() => {
    if (!highlightInviteId) {
      return;
    }
    const timer = window.setTimeout(() => setHighlightInviteId(null), 3200);
    return () => window.clearTimeout(timer);
  }, [highlightInviteId]);

  const onSubmit = submitHandler(async () => {
    setInviting(true);
    try {
      const department = options?.departments.find((row) => row.id === departmentId);
      const jobRole = options?.designations.find((row) => row.id === designationId);
      const body = await api<{
        success: true;
        message: string;
        data: { mode?: "invited" | "employed"; id?: string; membershipId?: string };
      }>("/api/org/employees/invite", {
        method: "POST",
        body: JSON.stringify({
          email,
          firstName,
          lastName,
          employeeNumber,
          departmentId,
          designationId,
          employmentType: employmentType || "User",
          salaryGradeId: salaryGradeId || null,
        }),
      });
      const mode: "employed" | "invited" = body.data.mode === "employed" ? "employed" : "invited";
      const successRow = {
        mode,
        id: body.data.id || body.data.membershipId || email.trim(),
        email: email.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        employeeNumber: employeeNumber.trim(),
        department: department?.name ?? null,
        roleName: jobRole?.name || "User",
      };
      if (mode === "invited" && body.data.id) {
        const nextInvite = {
          id: body.data.id,
          email: successRow.email,
          firstName: successRow.firstName,
          lastName: successRow.lastName,
          roleSlug: "member",
          roleName: successRow.roleName,
          employeeNumber: successRow.employeeNumber,
          department: successRow.department,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
        };
        setPeople((current) => {
          if (!current) {
            return { members: [], pendingInvites: [nextInvite] };
          }
          return {
            ...current,
            pendingInvites: [
              nextInvite,
              ...current.pendingInvites.filter((row) => row.id !== nextInvite.id),
            ],
          };
        });
        setHighlightInviteId(nextInvite.id);
        setRoster("onboarding");
      } else {
        setRoster("onboarded");
      }
      setPage(1);
      setInviteSuccess(successRow);
      showSuccess(body.message);
      setEmail("");
      setFirstName("");
      setLastName("");
      setEmployeeNumber("");
      setSalaryGradeId("");
      void load().catch(() => undefined);
    } finally {
      setInviting(false);
    }
  }, showError);

  const validateInvite = (form: HTMLFormElement) => {
    const nextErrors: Record<string, string> = {};
    const requiredValues: Array<[string, string]> = [
      ["firstName", firstName],
      ["lastName", lastName],
      ["email", email],
      ["employeeNumber", employeeNumber],
      ["entity", readUser()?.memberships?.[0]?.organization.name ?? ""],
      ["department", departmentId],
      ["designation", designationId],
      ["salaryGrade", salaryGradeId],
      ["employmentType", employmentType],
      ["joiningDate", (form.elements.namedItem("joiningDate") as HTMLInputElement)?.value ?? ""],
      ["workLocation", (form.elements.namedItem("workLocation") as HTMLInputElement)?.value ?? ""],
      ["employmentStatus", "active"],
    ];
    for (const [key, value] of requiredValues) {
      if (!value.trim()) nextErrors[key] = "This field is required.";
    }
    setInviteErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const inviteError = (key: string) =>
    inviteErrors[key] ? (
      <span className="field-error" role="alert">
        {inviteErrors[key]}
      </span>
    ) : null;

  const hasDepartments = Boolean(options?.departments.length);
  const rolesForDepartment = (options?.designations || []).filter(
    (row) => row.departmentId === departmentId,
  );
  const hasJobRoles = Boolean(options?.designations.length);
  const canOpenInvite = hasDepartments && hasJobRoles && inviteReady !== false;
  const optionsReady = options !== null;
  const setupIncomplete = Boolean(canInvite && optionsReady && (!hasDepartments || !hasJobRoles));
  const membersOnPage = people?.members.length ?? 0;
  const onboardedTotal = people?.onboardedTotal ?? people?.activeTotal ?? 0;
  const onboardingTotal = people?.onboardingTotal ?? people?.pendingInvites.length ?? 0;
  const offboardingTotal = people?.offboardingTotal ?? 0;
  const offboardedTotal = people?.offboardedTotal ?? people?.deactivatedTotal ?? 0;
  const resultTotal = people?.pagination?.total ?? 0;
  const totalPages = people?.pagination?.totalPages ?? 1;
  const isEmpty = roster === "onboarding" ? resultTotal === 0 : membersOnPage === 0;
  const showDirectoryToolbar = !isEmpty;
  const showSetupLoading = canInvite && !optionsReady;
  const completionIsLoading = (id: string) => !Object.hasOwn(profileCompletionById, id);

  const changeSort = (nextSortBy: string) => {
    setPage(1);
    if (sortBy === nextSortBy) {
      setSortOrder((current) => (current === "asc" ? "desc" : "asc"));
    } else {
      setSortBy(nextSortBy);
      setSortOrder("asc");
    }
  };

  const sortIndicator = (value: string) => (sortBy === value ? "⇅" : "⇅");

  const openExitTab = (caseId?: string, initiateOffboard = false) => {
    if (!canViewExit) return;
    setModuleTab("exit");
    setExitCaseId(caseId ?? "");
    setOffboardAction(initiateOffboard);
  };

  return (
    <div className="org-stack people-page">
      <header className="people-page-head">
        <div>
          <h1>Employee Management</h1>
          {showSetupLoading ? (
            <p className="lede">Loading people…</p>
          ) : setupIncomplete ? null : moduleTab === "exit" ? (
            <p className="lede">Manage resignations, company offboarding, and exit cases</p>
          ) : (
            <p className="lede">Manage and view all employees across your organization.</p>
          )}
        </div>
        <div className="people-page-actions">
          {canInvite &&
          !setupIncomplete &&
          !showSetupLoading &&
          moduleTab === "employees" &&
          (roster === "onboarded" || roster === "onboarding") ? (
            <Button type="button" onClick={() => setInviteOpen(true)} disabled={!canOpenInvite}>
              <UserPlus size={16} strokeWidth={2.2} aria-hidden />
              Onboard Employee
            </Button>
          ) : null}
          {canViewExit &&
          canCreateOffboard &&
          !setupIncomplete &&
          !showSetupLoading &&
          moduleTab === "exit" ? (
            <Button type="button" variant="ghost" onClick={() => openExitTab(undefined, true)}>
              <UserMinus size={16} strokeWidth={2.2} aria-hidden />
              Initiate Offboarding
            </Button>
          ) : null}
        </div>
      </header>

      {directoryScope && directoryScope !== "ORGANIZATION" ? (
        <div className="directory-scope-banner" role="status">
          Showing{" "}
          {directoryScope === "TEAM"
            ? "your direct reports"
            : directoryScope === "DEPARTMENT"
              ? "people in your department"
              : directoryScope === "SELF"
                ? "only your profile"
                : "a limited directory view"}{" "}
          based on your access scope.
        </div>
      ) : null}

      {showSetupLoading || (loading && !people) ? (
        <LoadingMark label="Loading People" />
      ) : setupIncomplete ? (
        <section className="people-setup-gate" aria-label="Entity structure setup required">
          <div className="struct-empty-panel is-setup-gate">
            {!hasDepartments ? (
              <>
                <h3>Departments required</h3>
                <p>
                  Job titles belong to a department, and every employee needs a job title when you
                  onboard them. Add at least one department in Entity structure to continue.
                </p>
              </>
            ) : (
              <>
                <h3>Job titles required</h3>
                <p>
                  Every employee needs a job title. Finish setting up Entity structure, then return
                  here to onboard your team.
                </p>
              </>
            )}
            <Link to={orgPath(orgSlug, "structure")}>
              <Button type="button">Go to Entity structure</Button>
            </Link>
          </div>
        </section>
      ) : (
        <section
          className={`card employee-management-panel${loading ? " is-refreshing" : ""}`}
          aria-busy={loading}
        >
          {canViewExit ? (
            <div className="people-module-tabs" role="tablist" aria-label="Employee management">
              <button
                type="button"
                role="tab"
                aria-selected={moduleTab === "employees"}
                className={`people-module-tab${moduleTab === "employees" ? " is-active" : ""}`}
                onClick={() => {
                  setModuleTab("employees");
                  setExitCaseId("");
                  setOffboardAction(false);
                }}
              >
                Employees
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={moduleTab === "exit"}
                className={`people-module-tab${moduleTab === "exit" ? " is-active" : ""}`}
                onClick={() => openExitTab()}
              >
                Exit &amp; Offboarding
              </button>
            </div>
          ) : null}

          {moduleTab === "exit" && canViewExit ? (
            <div className="people-module-body">
              <Suspense fallback={<LoadingMark label="Loading exit management" />}>
                <OrgExitManagementPage
                  permissions={permissions}
                  embedded
                  initialCaseId={exitCaseId || null}
                  openOffboard={offboardAction}
                  initialOffboardMembershipId={offboardMembershipId || null}
                  initialPeopleRoster={exitRoster === "cases" ? null : exitRoster}
                  onPeopleRosterChange={(next) => setExitRoster(next ?? "cases")}
                  onOffboardHandled={() => setOffboardAction(false)}
                  onCaseClosed={() => setExitCaseId("")}
                />
              </Suspense>
            </div>
          ) : (
            <div className="people-module-body people-directory">
              {canManagePeople ? (
                <div className="employee-roster-tabs" role="tablist" aria-label="Employee roster">
                  {(
                    [
                      { id: "onboarded", label: "Onboarded Employees", count: onboardedTotal },
                      { id: "onboarding", label: "Onboarding In Progress", count: onboardingTotal },
                      { id: "offboarded", label: "Offboarded Employees", count: offboardedTotal },
                      {
                        id: "offboarding",
                        label: "Offboarding In Progress",
                        count: offboardingTotal,
                      },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={roster === tab.id}
                      className={`employee-roster-tab${roster === tab.id ? " is-active" : ""}`}
                      onClick={() => {
                        setPage(1);
                        setRoster(tab.id);
                        setStatusFilter("");
                        if (tab.id === "onboarding") setEmploymentTypeFilter("");
                      }}
                    >
                      {tab.label}
                      {` (${tab.count})`}
                    </button>
                  ))}
                </div>
              ) : null}
              {showDirectoryToolbar ? (
                <div className={`people-directory-toolbar${filtersOpen ? " is-filters-open" : ""}`}>
                  <label className="employee-search-field">
                    <input
                      type="search"
                      placeholder="Search employees"
                      value={search}
                      onChange={(event) => {
                        setPage(1);
                        setSearch(event.target.value);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className={`people-tool-btn${filtersOpen ? " is-active" : ""}`}
                    aria-label={filtersOpen ? "Hide filters" : "Show filters"}
                    aria-pressed={filtersOpen}
                    onClick={() => setFiltersOpen((current) => !current)}
                  >
                    <Filter size={16} strokeWidth={2} aria-hidden />
                    <span>Filter</span>
                  </button>
                  {filtersOpen ? (
                    <>
                      <Select
                        className="people-filter-pill"
                        value={departmentFilter}
                        onChange={(next) => {
                          setPage(1);
                          setDepartmentFilter(next);
                        }}
                        placeholder="Team"
                        options={[
                          { value: "", label: "Team" },
                          ...(options?.departments.map((row) => ({
                            value: row.id,
                            label: row.name,
                          })) ?? []),
                        ]}
                      />
                      <Select
                        className="people-filter-pill"
                        value={designationFilter}
                        onChange={(next) => {
                          setPage(1);
                          setDesignationFilter(next);
                        }}
                        placeholder="Job title"
                        options={[
                          { value: "", label: "Job title" },
                          ...(options?.designations.map((row) => ({
                            value: row.id,
                            label: row.name,
                          })) ?? []),
                        ]}
                      />
                      {roster !== "onboarding" ? (
                        <Select
                          className="people-filter-pill"
                          value={employmentTypeFilter}
                          onChange={(next) => {
                            setPage(1);
                            setEmploymentTypeFilter(next);
                          }}
                          placeholder="Employee Type"
                          options={[
                            { value: "", label: "Employee Type" },
                            ...(options?.employeeTypes?.map((t) => ({
                              value: t.name,
                              label: t.name,
                            })) ?? [
                              { value: "User", label: "User" },
                              { value: "Full-time", label: "Full time" },
                              { value: "Part-time", label: "Part time" },
                              { value: "Intern", label: "Intern" },
                              { value: "Contract", label: "Contract" },
                            ]),
                          ]}
                        />
                      ) : null}
                      {roster === "onboarded" ? (
                        <Select
                          className="people-filter-pill"
                          value={statusFilter}
                          onChange={(next) => {
                            setPage(1);
                            setStatusFilter(next);
                          }}
                          placeholder="Status"
                          options={[
                            { value: "", label: "Status" },
                            { value: "active", label: "Active" },
                            { value: "on_leave", label: "On leave" },
                          ]}
                        />
                      ) : null}
                      {hasActiveFilters ? (
                        <button
                          type="button"
                          className="people-clear-btn"
                          onClick={clearDirectoryFilters}
                        >
                          <X size={14} strokeWidth={2.4} aria-hidden />
                          Clear
                        </button>
                      ) : null}
                    </>
                  ) : null}
                  <div className="people-sort-wrap">
                    <button
                      type="button"
                      className={`people-tool-btn${sortMenuOpen ? " is-active" : ""}`}
                      aria-label="Sort"
                      aria-expanded={sortMenuOpen}
                      onClick={() => setSortMenuOpen((current) => !current)}
                    >
                      <ArrowUpDown size={16} strokeWidth={2} aria-hidden />
                    </button>
                    {sortMenuOpen ? (
                      <div className="people-sort-menu" role="menu">
                        {(
                          [
                            { value: "name", label: "Name" },
                            { value: "employeeNumber", label: "Employee ID" },
                            { value: "department", label: "Team" },
                            { value: "joinedOn", label: "Join date" },
                          ] as const
                        ).map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            role="menuitem"
                            className={sortBy === option.value ? "is-on" : ""}
                            onClick={() => {
                              setPage(1);
                              if (sortBy === option.value) {
                                setSortOrder((current) => (current === "asc" ? "desc" : "asc"));
                              } else {
                                setSortBy(option.value);
                                setSortOrder("asc");
                              }
                              setSortMenuOpen(false);
                            }}
                          >
                            {option.label}
                            {sortBy === option.value ? (sortOrder === "asc" ? " ↑" : " ↓") : ""}
                          </button>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </div>
              ) : null}
              {loading ? (
                <LoadingMark label="Loading people" />
              ) : isEmpty ? (
                <div className="struct-empty-panel">
                  <h3>
                    {roster === "offboarded"
                      ? "No offboarded employees"
                      : roster === "onboarding"
                        ? "No onboarding in progress"
                        : roster === "offboarding"
                          ? "No offboarding in progress"
                          : "No employees yet"}
                  </h3>
                  <p>
                    {roster === "offboarded"
                      ? "Offboarded employees appear here and are excluded from active headcount."
                      : roster === "onboarding"
                        ? "Pending invites stay here until the person accepts and joins."
                        : roster === "offboarding"
                          ? "Voluntary exit and offboarding cases in progress appear here."
                          : canInvite && canOpenInvite
                            ? "Use Onboard Employee to add your first team member."
                            : "Complete setup steps, then invite your first employee."}
                  </p>
                  {roster !== "offboarded" &&
                  roster !== "offboarding" &&
                  canInvite &&
                  canOpenInvite ? (
                    <Button type="button" onClick={() => setInviteOpen(true)}>
                      <UserPlus size={16} strokeWidth={2.2} aria-hidden />
                      Onboard Employee
                    </Button>
                  ) : null}
                </div>
              ) : (
                <>
                  {membersOnPage ? (
                    <div className="people-group">
                      <div className="people-group-head">
                        <h2>{`Employees (${people?.pagination?.total ?? membersOnPage})`}</h2>
                      </div>
                      <div className="data-table-wrap">
                        <table className="data-table employee-directory-table">
                          <thead>
                            <tr>
                              <th>
                                <button
                                  type="button"
                                  className="employee-table-sort"
                                  onClick={() => changeSort("name")}
                                  aria-label={`Sort by employee ${sortBy === "name" && sortOrder === "asc" ? "descending" : "ascending"}`}
                                >
                                  Employee <span aria-hidden>{sortIndicator("name")}</span>
                                </button>
                              </th>
                              <th>
                                <button
                                  type="button"
                                  className="employee-table-sort"
                                  onClick={() => changeSort("employeeNumber")}
                                  aria-label={`Sort by employee ID ${sortBy === "employeeNumber" && sortOrder === "asc" ? "descending" : "ascending"}`}
                                >
                                  Employee ID{" "}
                                  <span aria-hidden>{sortIndicator("employeeNumber")}</span>
                                </button>
                              </th>
                              <th>
                                <button
                                  type="button"
                                  className="employee-table-sort"
                                  onClick={() => changeSort("department")}
                                  aria-label={`Sort by department ${sortBy === "department" && sortOrder === "asc" ? "descending" : "ascending"}`}
                                >
                                  Departments <span aria-hidden>{sortIndicator("department")}</span>
                                </button>
                              </th>
                              <th>
                                <button
                                  type="button"
                                  className="employee-table-sort"
                                  onClick={() => changeSort("designation")}
                                  aria-label={`Sort by job type ${sortBy === "designation" && sortOrder === "asc" ? "descending" : "ascending"}`}
                                >
                                  Job type <span aria-hidden>{sortIndicator("designation")}</span>
                                </button>
                              </th>
                              <th>
                                {roster === "offboarded"
                                  ? "Last Working Day"
                                  : "Profile Completion"}
                              </th>
                              <th>{canViewEmployeeDetail ? "View" : "Manager"}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(sortBy === "designation"
                              ? people!.members.toSorted((left, right) => {
                                  const leftPosition = left.designation || left.roleName || "";
                                  const rightPosition = right.designation || right.roleName || "";
                                  const result = leftPosition.localeCompare(rightPosition);
                                  return sortOrder === "asc" ? result : -result;
                                })
                              : people!.members
                            ).map((member) => (
                              <tr key={member.id}>
                                <td>
                                  <span className="people-table-name">
                                    <PersonAvatar
                                      firstName={member.firstName}
                                      lastName={member.lastName}
                                      email={member.email}
                                      avatarUrl={member.avatarUrl}
                                      size="sm"
                                    />
                                    {[member.firstName, member.lastName]
                                      .filter(Boolean)
                                      .join(" ") || member.email}
                                  </span>
                                </td>
                                <td className={member.employeeNumber ? undefined : "is-empty-cell"}>
                                  {member.employeeNumber || "—"}
                                </td>
                                <td className={member.department ? undefined : "is-empty-cell"}>
                                  {member.department || "—"}
                                </td>
                                <td
                                  className={
                                    member.designation || member.roleName
                                      ? undefined
                                      : "is-empty-cell"
                                  }
                                >
                                  {member.designation || member.roleName || "—"}
                                </td>
                                <td>
                                  {roster === "offboarded" ? (
                                    member.lastWorkingDay ? (
                                      formatPeopleDate(member.lastWorkingDay)
                                    ) : (
                                      "—"
                                    )
                                  ) : (
                                    <div className="people-profile-completion">
                                      <span
                                        className={
                                          completionIsLoading(member.id) ? "is-loading" : undefined
                                        }
                                      >
                                        {profileCompletionById[member.id] ?? 0}%
                                        {completionIsLoading(member.id) ? (
                                          <i aria-hidden>...</i>
                                        ) : null}
                                      </span>
                                      <span className="people-profile-progress" aria-hidden>
                                        <span
                                          className={
                                            completionIsLoading(member.id)
                                              ? "is-loading"
                                              : undefined
                                          }
                                          style={{
                                            width: `${profileCompletionById[member.id] ?? 0}%`,
                                          }}
                                        />
                                      </span>
                                    </div>
                                  )}
                                </td>
                                <td
                                  className={
                                    !canViewEmployeeDetail && !member.reportsTo
                                      ? "is-empty-cell"
                                      : undefined
                                  }
                                >
                                  {canViewEmployeeDetail ? (
                                    <Link
                                      className="text-btn"
                                      to={`${orgPath(orgSlug, `people/${member.id}`)}?roster=${roster}`}
                                    >
                                      View
                                    </Link>
                                  ) : (
                                    member.reportsTo?.name || "—"
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}

                  {roster === "onboarding" && resultTotal > 0 ? (
                    <div className="people-group">
                      <div className="people-group-head">
                        <h2>Onboarding in progress</h2>
                        <span className="people-group-count">{resultTotal}</span>
                      </div>
                      <div className="data-table-wrap">
                        <table className="data-table people-directory-table">
                          <thead>
                            <tr>
                              <th>Employee</th>
                              <th>Employee ID</th>
                              <th>Departments</th>
                              <th>Job type</th>
                              <th>Profile Completion</th>
                              {canViewEmployeeDetail ? <th>Actions</th> : null}
                            </tr>
                          </thead>
                          <tbody>
                            {people!.pendingInvites.map((invite) => {
                              const completion = profileCompletionById[invite.id] ?? 0;
                              const completionLoading = completionIsLoading(invite.id);
                              return (
                                <tr
                                  key={invite.id}
                                  className={invite.id === highlightInviteId ? "is-new" : undefined}
                                >
                                  <td>
                                    <span className="people-table-name">
                                      <PersonAvatar
                                        firstName={invite.firstName}
                                        lastName={invite.lastName}
                                        email={invite.email}
                                        size="sm"
                                      />
                                      {[invite.firstName, invite.lastName]
                                        .filter(Boolean)
                                        .join(" ") || invite.email}
                                    </span>
                                  </td>
                                  <td>{invite.employeeNumber || "—"}</td>
                                  <td>{invite.department || "—"}</td>
                                  <td>{invite.roleName || "—"}</td>
                                  <td>
                                    <div className="people-profile-completion">
                                      <span
                                        className={completionLoading ? "is-loading" : undefined}
                                      >
                                        {completion}%
                                        {completionLoading ? <i aria-hidden>...</i> : null}
                                      </span>
                                      <span className="people-profile-progress" aria-hidden>
                                        <span
                                          className={completionLoading ? "is-loading" : undefined}
                                          style={{ width: `${completion}%` }}
                                        />
                                      </span>
                                    </div>
                                  </td>
                                  {canViewEmployeeDetail ? (
                                    <td>
                                      <Link
                                        className="text-btn"
                                        to={orgPath(orgSlug, `people/invite/${invite.id}`)}
                                      >
                                        View
                                      </Link>
                                    </td>
                                  ) : null}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}
                  {totalPages > 1 ? (
                    <div className="people-pagination">
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={page <= 1}
                        onClick={() => setPage((current) => Math.max(1, current - 1))}
                      >
                        Previous
                      </Button>
                      <span>Page {page}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={page >= totalPages}
                        onClick={() => setPage((current) => current + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          )}
        </section>
      )}

      {inviteOpen && canOpenInvite ? (
        <div className="guide-overlay is-drawer" role="presentation">
          {inviteSuccess ? (
            <div
              className="guide-modal is-drawer people-invite-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="people-invite-success-title"
            >
              <div className="guide-modal-head">
                <div />
                <button
                  type="button"
                  className="workspace-icon-btn"
                  aria-label="Close"
                  onClick={closeInviteModal}
                >
                  <X size={16} />
                </button>
              </div>
              <div className="people-invite-success" role="document">
                <div className="people-invite-success-icon-wrap" aria-hidden="true">
                  <div className="people-invite-success-icon-badge">
                    <CheckCircle2 size={42} strokeWidth={2.2} />
                  </div>
                </div>
                <h2 id="people-invite-success-title">
                  {inviteSuccess.mode === "employed" ? "Employee Added!" : "Invite sent"}
                </h2>
                <p className="people-invite-success-copy">
                  {inviteSuccess.mode === "employed" ? (
                    <>
                      An onboarding invitation has been sent to{" "}
                      <strong>{inviteSuccess.email}</strong>.
                    </>
                  ) : (
                    <>
                      An onboarding invitation has been sent to{" "}
                      <strong>{inviteSuccess.email}</strong>.
                    </>
                  )}
                </p>
                <Button
                  type="button"
                  onClick={closeInviteModal}
                  className="people-invite-success-btn"
                >
                  Done
                </Button>
              </div>
            </div>
          ) : (
            <form
              className={`guide-modal is-drawer people-invite-modal${inviting ? " is-busy" : ""}`}
              role="dialog"
              aria-modal="true"
              aria-labelledby="people-invite-title"
              aria-busy={inviting}
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (!validateInvite(event.currentTarget)) return;
                void onSubmit(event);
              }}
            >
              <style>{`
                .people-invite-modal .custom-select {
                  position: relative;
                  width: 100%;
                  min-width: 0;
                  height: 2.25rem;
                  min-height: 2.25rem;
                  padding: 0;
                  border: 0;
                  background: transparent;
                  overflow: visible;
                  z-index: 1;
                }
                .people-invite-modal .people-invite-fields,
                .people-invite-modal .grid-2,
                .people-invite-modal .grid-2 > label {
                  overflow: visible !important;
                }
                .people-invite-modal .custom-select.is-open {
                  z-index: 50;
                }
                .people-invite-modal .custom-select-trigger {
                  width: 100%;
                  min-width: 0;
                  height: 2.25rem !important;
                  min-height: 2.25rem !important;
                  box-sizing: border-box;
                  padding: 0 0.65rem !important;
                  border: 1px solid var(--line);
                  border-radius: 6px;
                  background: var(--surface);
                  color: var(--text);
                  font-size: 0.75rem;
                }
                .people-invite-modal .custom-select-trigger:hover,
                .people-invite-modal .custom-select.is-open .custom-select-trigger,
                .people-invite-modal .custom-select-trigger:focus-visible {
                  border-color: var(--primary);
                  box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary) 18%, transparent);
                  outline: none;
                }
                .people-invite-modal .custom-select-chevron {
                  display: inline-flex;
                  align-items: center;
                  justify-content: center;
                  flex: 0 0 auto;
                }
                .people-invite-modal .custom-select-menu {
                  position: absolute;
                  left: 0;
                  right: 0;
                  top: calc(100% + 0.25rem);
                  width: 100%;
                  min-width: 100%;
                  max-height: 12rem;
                  margin-top: 0.25rem;
                  padding: 0.3rem;
                  border: 1px solid var(--line);
                  border-radius: 6px;
                  background: var(--surface);
                  box-shadow: 0 8px 18px color-mix(in srgb, var(--navy) 18%, transparent);
                  z-index: 20;
                }
                .people-invite-modal .custom-select-search {
                  width: 100%;
                  height: 1.85rem;
                  box-sizing: border-box;
                  padding: 0 0.55rem;
                  border: 1px solid var(--line);
                  border-radius: 4px;
                  background: var(--surface);
                  color: var(--text);
                  font-size: 0.7rem;
                }
                .people-invite-modal .custom-select-search::placeholder {
                  color: var(--muted);
                  opacity: 1;
                }
                .people-invite-modal .custom-select-menu li > button {
                  width: 100%;
                  min-height: 1.85rem;
                  padding: 0.35rem 0.55rem;
                  border: 0;
                  border-radius: 3px;
                  background: transparent;
                  color: var(--text);
                  font: inherit;
                  font-size: 0.72rem;
                  text-align: left;
                  cursor: pointer;
                }
                .people-invite-modal .custom-select-menu li > button:hover,
                .people-invite-modal .custom-select-menu li > button.is-on {
                  background: color-mix(in srgb, var(--primary) 14%, var(--surface));
                  color: var(--primary);
                }
                .people-invite-modal .grid-2 > label > input {
                  height: 2.25rem !important;
                  min-height: 2.25rem !important;
                  padding: 0 0.65rem !important;
                  font-size: 0.75rem !important;
                  width: 100%;
                  box-sizing: border-box;
                  border-radius: 6px;
                  background: var(--surface);
                  color: var(--text);
                  border: 1px solid var(--line);
                }
                .people-invite-modal .grid-2 {
                  grid-template-columns: repeat(2, minmax(0, 1fr));
                  align-items: start;
                }
                .people-invite-modal .grid-2 > label {
                  display: grid;
                  grid-template-rows: 1rem 0.85rem 2.25rem;
                  align-content: start;
                  width: 100%;
                  min-width: 0;
                  box-sizing: border-box;
                }
                .people-invite-modal .grid-2 > label .field-help {
                  grid-row: 2;
                  min-height: 0.85rem;
                  margin: 0;
                  overflow: visible;
                  white-space: nowrap;
                  text-overflow: clip;
                  font-size: 0.7rem;
                  line-height: 0.85rem;
                }
                .people-invite-modal .grid-2 > label .field-error {
                  display: block;
                  margin-top: 0.2rem;
                  color: #ef233c;
                  font-size: 0.65rem;
                  line-height: 0.8rem;
                  font-weight: 500;
                }
                .people-invite-modal .grid-2 > label > input,
                .people-invite-modal .grid-2 > label > .custom-select {
                  grid-row: 3;
                  width: 100%;
                  min-width: 0;
                  max-width: none;
                  box-sizing: border-box;
                }
                .people-invite-modal .grid-2 > label > input[type="date"] {
                  height: 2.25rem !important;
                }
                .people-invite-modal .form-save-actions {
                  margin-top: 0.75rem !important;
                  padding-top: 0.25rem;
                }
              `}</style>
              {inviting ? (
                <div className="people-invite-busy" aria-hidden>
                  <LoadingMark label="Sending invite" />
                </div>
              ) : null}
              <div className="guide-modal-head">
                <div>
                  <h2 id="people-invite-title" style={{ fontSize: "1rem", margin: 0 }}>
                    Add Employee
                  </h2>
                  <p className="hint" style={{ fontSize: "0.75rem", margin: "0.25rem 0 0" }}>
                    They receive an email invite and complete personal details.
                  </p>
                </div>
                <button
                  type="button"
                  className="workspace-icon-btn"
                  aria-label="Close"
                  disabled={inviting}
                  onClick={closeInviteModal}
                >
                  <X size={16} />
                </button>
              </div>
              <fieldset
                className="people-invite-fields"
                disabled={inviting}
                style={{ display: "grid", gap: "0.5rem", minWidth: 0, padding: 0 }}
              >
                <h3
                  className="people-invite-section-title"
                  style={{ margin: "0.1rem 0 0", fontSize: "0.875rem", lineHeight: 1.2 }}
                >
                  Basic information
                </h3>
                <div
                  className="grid-2"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    gap: "0.4rem 1rem",
                    minWidth: 0,
                  }}
                >
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>First name</FieldLabel>
                    <input
                      style={{
                        width: "100%",
                        minWidth: 0,
                        boxSizing: "border-box",
                        height: "2.25rem",
                        minHeight: 0,
                        borderRadius: "6px",
                        fontSize: "0.75rem",
                      }}
                      value={firstName}
                      onChange={(e) => {
                        setFirstName(e.target.value);
                        setInviteErrors((current) => ({ ...current, firstName: "" }));
                      }}
                      required
                    />
                    {inviteError("firstName")}
                  </label>
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Last name</FieldLabel>
                    <input
                      style={{
                        width: "100%",
                        minWidth: 0,
                        boxSizing: "border-box",
                        height: "2.25rem",
                        minHeight: 0,
                        borderRadius: "6px",
                        fontSize: "0.75rem",
                      }}
                      value={lastName}
                      onChange={(e) => {
                        setLastName(e.target.value);
                        setInviteErrors((current) => ({ ...current, lastName: "" }));
                      }}
                      required
                    />
                    {inviteError("lastName")}
                  </label>
                </div>
                <div
                  className="grid-2"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    gap: "0.55rem 1rem",
                    minWidth: 0,
                  }}
                >
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Work email</FieldLabel>
                    <input
                      style={{
                        width: "100%",
                        minWidth: 0,
                        boxSizing: "border-box",
                        height: "2.5rem",
                        borderRadius: "6px",
                        fontSize: "0.75rem",
                      }}
                      type="email"
                      value={email}
                      onChange={(e) => {
                        setEmail(e.target.value);
                        setInviteErrors((current) => ({ ...current, email: "" }));
                      }}
                      required
                    />
                    {inviteError("email")}
                  </label>
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Employee ID</FieldLabel>
                    <input
                      style={{
                        width: "100%",
                        minWidth: 0,
                        boxSizing: "border-box",
                        height: "2.5rem",
                        borderRadius: "6px",
                        fontSize: "0.75rem",
                      }}
                      value={employeeNumber}
                      onChange={(e) => {
                        setEmployeeNumber(e.target.value);
                        setInviteErrors((current) => ({ ...current, employeeNumber: "" }));
                      }}
                      placeholder="EMP-0001"
                      required
                    />
                    {inviteError("employeeNumber")}
                  </label>
                </div>
                <h3
                  className="people-invite-section-title"
                  style={{ margin: "0.15rem 0 0", fontSize: "0.875rem", lineHeight: 1.2 }}
                >
                  Organization
                </h3>
                <div
                  className="grid-2"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    gap: "0.55rem 1rem",
                    minWidth: 0,
                  }}
                >
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Entity/Company</FieldLabel>
                    <Select
                      value={readUser()?.memberships?.[0]?.organization.name ?? ""}
                      onChange={() => undefined}
                      required
                      compact
                      placeholder="Select entity/company"
                      options={[
                        ...(options?.companies ?? []).map((company) => ({
                          value: company.name,
                          label: company.name,
                        })),
                        ...(!options?.companies?.some(
                          (company) =>
                            company.name === readUser()?.memberships?.[0]?.organization.name,
                        )
                          ? [
                              {
                                value: readUser()?.memberships?.[0]?.organization.name ?? "",
                                label: readUser()?.memberships?.[0]?.organization.name ?? "Entity",
                              },
                            ]
                          : []),
                      ]}
                    />
                    {inviteError("entity")}
                  </label>
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Department</FieldLabel>
                    <Select
                      value={departmentId}
                      onChange={(nextDept) => {
                        setDepartmentId(nextDept);
                        setInviteErrors((current) => ({ ...current, department: "" }));
                        const nextRole = (options?.designations || []).find(
                          (row) => row.departmentId === nextDept,
                        );
                        setDesignationId(nextRole?.id || "");
                      }}
                      compact
                      required
                      placeholder="Select department"
                      options={[
                        { value: "", label: "Select department" },
                        ...(options?.departments || []).map((row) => ({
                          value: row.id,
                          label: row.name,
                        })),
                      ]}
                    />
                    {inviteError("department")}
                  </label>
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Job Role/Designation</FieldLabel>
                    <span className="field-help">Access comes from this job role.</span>
                    <Select
                      value={designationId}
                      onChange={(next) => {
                        setDesignationId(next);
                        setInviteErrors((current) => ({ ...current, designation: "" }));
                      }}
                      compact
                      required
                      placeholder="Select job title"
                      options={[
                        { value: "", label: "Select job title" },
                        ...rolesForDepartment.map((row) => ({
                          value: row.id,
                          label: row.name,
                        })),
                      ]}
                    />
                    {inviteError("designation")}
                  </label>
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Job Level/Grade</FieldLabel>
                    <Select
                      value={salaryGradeId}
                      onChange={(next) => {
                        setSalaryGradeId(next);
                        setInviteErrors((current) => ({ ...current, salaryGrade: "" }));
                      }}
                      compact
                      placeholder="Select level (optional)"
                      options={[
                        { value: "", label: "No level assigned" },
                        ...(options?.salaryGrades || []).map((lvl) => ({
                          value: lvl.id,
                          label: lvl.code ? `${lvl.name} (${lvl.code})` : lvl.name,
                        })),
                      ]}
                    />
                    {inviteError("salaryGrade")}
                  </label>
                </div>
                <h3
                  className="people-invite-section-title"
                  style={{ margin: "0.15rem 0 0", fontSize: "0.875rem", lineHeight: 1.2 }}
                >
                  Employment
                </h3>
                <div
                  className="grid-2"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                    gap: "0.55rem 1rem",
                    minWidth: 0,
                  }}
                >
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Employee type</FieldLabel>
                    <Select
                      value={employmentType}
                      onChange={(next) => {
                        setEmploymentType(next);
                        setInviteErrors((current) => ({ ...current, employmentType: "" }));
                      }}
                      compact
                      options={[
                        ...(options?.employeeTypes?.map((t) => ({
                          value: t.name,
                          label: t.name,
                        })) ?? [
                          { value: "User", label: "User" },
                          { value: "Full-time", label: "Full time" },
                          { value: "Part-time", label: "Part time" },
                          { value: "Intern", label: "Intern" },
                          { value: "Contract", label: "Contract" },
                        ]),
                      ]}
                    />
                    {inviteError("employmentType")}
                  </label>
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Date of Joining</FieldLabel>
                    <input
                      name="joiningDate"
                      type="date"
                      style={{
                        width: "100%",
                        minWidth: 0,
                        boxSizing: "border-box",
                        height: "2.5rem",
                        borderRadius: "6px",
                        fontSize: "0.75rem",
                      }}
                      defaultValue={new Date().toISOString().slice(0, 10)}
                    />
                    {inviteError("joiningDate")}
                  </label>
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Work Location</FieldLabel>
                    <input
                      name="workLocation"
                      style={{
                        width: "100%",
                        minWidth: 0,
                        boxSizing: "border-box",
                        height: "2.5rem",
                        borderRadius: "6px",
                        fontSize: "0.75rem",
                      }}
                      placeholder="Enter work location"
                      onChange={() =>
                        setInviteErrors((current) => ({ ...current, workLocation: "" }))
                      }
                    />
                    {inviteError("workLocation")}
                  </label>
                  <label style={{ minWidth: 0, fontSize: "0.75rem" }}>
                    <FieldLabel required>Employment Status</FieldLabel>
                    <Select
                      value="active"
                      onChange={() => undefined}
                      compact
                      options={[{ value: "active", label: "Active" }]}
                    />
                    {inviteError("employmentStatus")}
                  </label>
                </div>
              </fieldset>
              <div
                className="form-save-actions"
                style={{ justifyContent: "flex-end", gap: "0.65rem", marginTop: "0.75rem" }}
              >
                <Button
                  type="button"
                  variant="ghost"
                  disabled={inviting}
                  onClick={closeInviteModal}
                  style={{
                    minWidth: "7.5rem",
                    height: "2.5rem",
                    minHeight: "2.5rem",
                    padding: "0 1.25rem",
                    borderRadius: "6px",
                    boxSizing: "border-box",
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={inviting}
                  className={inviting ? "is-busy" : ""}
                  style={{
                    minWidth: "13.25rem",
                    height: "2.5rem",
                    minHeight: "2.5rem",
                    padding: "0 1.25rem",
                    borderRadius: "6px",
                    boxSizing: "border-box",
                  }}
                >
                  {inviting ? (
                    <>
                      <TypingLoader size="sm" decorative />
                      Sending invite…
                    </>
                  ) : (
                    "Save & Invite"
                  )}
                </Button>
              </div>
            </form>
          )}
        </div>
      ) : null}
    </div>
  );
}
