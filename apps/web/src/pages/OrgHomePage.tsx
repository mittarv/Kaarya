import {
  ArrowUpDown,
  ArrowUpRight,
  BriefcaseBusiness,
  Building2,
  CheckCircle2,
  Filter,
  CircleDollarSign,
  Layers3,
  Network,
  Wallet,
  Search,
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
import SensitiveField, { fieldIsMasked, fieldRequiresRevealReason } from "../ui/SensitiveField";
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
import OrgMyLeavePage from "./OrgMyLeavePage";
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
      !item.to.endsWith("/tools") &&
      !(hasPeopleDirectory && (item.id === "exit_management" || item.id === "voluntary_exit")) &&
      all.findIndex((row) => (row.to.split("?")[0] ?? row.to) === pathOnly) === index
    );
  });
  const mySpace = {
    id: "my_space",
    name: "My Space",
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
        <LeaveSection permissions={permissions} isEmployed={workspace.isEmployed !== false} />
      ) : null}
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
          initialTab="mine"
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
      {section === "people" && !inviteId ? (
        <PeopleTab orgSlug={slug} permissions={permissions} />
      ) : null}
      {section === "people" && (personId || inviteId) ? (
        can(permissions, "people.read") || inviteId ? (
          <div className="profile-route-modal employee-route-modal" role="presentation">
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

function EmployeeLeaveAttendance({
  permissions,
  canAttendance,
  canLeave,
  isEmployed = true,
}: {
  permissions: string[];
  canAttendance: boolean;
  canLeave: boolean;
  isEmployed?: boolean;
}) {
  const initial: "leave" | "attendance" = canLeave ? "leave" : "attendance";
  const [view, setView] = useState<"leave" | "attendance">(initial);
  const [applyLeaveOpen, setApplyLeaveOpen] = useState(false);

  if (view === "attendance" && canAttendance) {
    return (
      <OrgMyAttendancePage
        permissions={permissions}
        isEmployed={isEmployed}
        onOpenLeave={canLeave ? () => setView("leave") : undefined}
        onApplyLeave={
          canLeave
            ? () => {
                setApplyLeaveOpen(true);
                setView("leave");
              }
            : undefined
        }
      />
    );
  }

  return (
    <OrgMyLeavePage
      permissions={permissions}
      onOpenAttendance={canAttendance ? () => setView("attendance") : undefined}
      initialApplyOpen={applyLeaveOpen}
      onClearInitialApply={() => setApplyLeaveOpen(false)}
    />
  );
}

function LeaveSection({
  permissions,
  isEmployed = true,
}: {
  permissions: string[];
  isEmployed?: boolean;
}) {
  const canConfigurePolicies =
    permissions.includes("leave.edit") ||
    permissions.includes("policies.configure") ||
    permissions.includes("attendance.configure");
  const canApproveLeave = permissions.includes("leave.approve");
  const canApproveAttendance = permissions.includes("attendance.approve");
  const canApprove = canApproveLeave || canApproveAttendance;
  const canLeaveOps =
    permissions.includes("leave.create") ||
    permissions.includes("leave.view") ||
    permissions.includes("leave.adjust");
  const canAttendance =
    permissions.includes("attendance.view") ||
    permissions.includes("attendance.correct") ||
    permissions.includes("attendance.approve");
  const canCreate = permissions.includes("leave.create");
  const canMyLeave =
    canCreate || permissions.includes("leave.view") || permissions.includes("leave.approve");
  // Personal punch/history is self-service for employed members with leave or attendance access.
  const canMyAttendance =
    canAttendance ||
    canMyLeave ||
    permissions.includes("attendance.create") ||
    permissions.includes("attendance.approve");
  const isLeaveAdmin = canConfigurePolicies || canApprove;

  type LeaveTab =
    "my-leave" | "my-attendance" | "approvals" | "team-leave" | "team-attendance" | "policies";
  const initialTab: LeaveTab = canMyLeave
    ? "my-leave"
    : canMyAttendance
      ? "my-attendance"
      : canApprove
        ? "approvals"
        : canLeaveOps
          ? "team-leave"
          : canAttendance
            ? "team-attendance"
            : "policies";
  const [tab, setTab] = useState<LeaveTab>(initialTab);
  const [applyLeaveOpen, setApplyLeaveOpen] = useState(false);

  // Pure employees (no approve/configure) keep the focused Leave ↔ Attendance switcher.
  if (!isLeaveAdmin && (canMyLeave || canMyAttendance)) {
    return (
      <EmployeeLeaveAttendance
        permissions={permissions}
        canAttendance={canMyAttendance}
        canLeave={canMyLeave}
        isEmployed={isEmployed}
      />
    );
  }

  return (
    <div className="org-stack org-stack-compact">
      <div className="policy-tabs" role="tablist" aria-label="Leave & Attendance sections">
        {canMyLeave ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "my-leave"}
            className={`policy-tab${tab === "my-leave" ? " is-active" : ""}`}
            onClick={() => setTab("my-leave")}
          >
            My leave
          </button>
        ) : null}
        {canMyAttendance ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "my-attendance"}
            className={`policy-tab${tab === "my-attendance" ? " is-active" : ""}`}
            onClick={() => setTab("my-attendance")}
          >
            My attendance
          </button>
        ) : null}
        {canApprove ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "approvals"}
            className={`policy-tab${tab === "approvals" ? " is-active" : ""}`}
            onClick={() => setTab("approvals")}
          >
            Approvals
          </button>
        ) : null}
        {canLeaveOps ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "team-leave"}
            className={`policy-tab${tab === "team-leave" ? " is-active" : ""}`}
            onClick={() => setTab("team-leave")}
          >
            Team leave
          </button>
        ) : null}
        {canAttendance ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "team-attendance"}
            className={`policy-tab${tab === "team-attendance" ? " is-active" : ""}`}
            onClick={() => setTab("team-attendance")}
          >
            Team attendance
          </button>
        ) : null}
        {canConfigurePolicies ? (
          <button
            type="button"
            role="tab"
            aria-selected={tab === "policies"}
            className={`policy-tab${tab === "policies" ? " is-active" : ""}`}
            onClick={() => setTab("policies")}
          >
            Leaves and Holidays
          </button>
        ) : null}
      </div>
      {tab === "my-leave" && canMyLeave ? (
        <OrgMyLeavePage
          permissions={permissions}
          onOpenAttendance={canMyAttendance ? () => setTab("my-attendance") : undefined}
          initialApplyOpen={applyLeaveOpen}
          onClearInitialApply={() => setApplyLeaveOpen(false)}
        />
      ) : null}
      {tab === "my-attendance" && canMyAttendance ? (
        <OrgMyAttendancePage
          permissions={permissions}
          isEmployed={isEmployed}
          onOpenLeave={canMyLeave ? () => setTab("my-leave") : undefined}
          onApplyLeave={
            canMyLeave
              ? () => {
                  setApplyLeaveOpen(true);
                  setTab("my-leave");
                }
              : undefined
          }
        />
      ) : null}
      {tab === "approvals" && canApprove ? (
        <OrgLeaveOpsPage permissions={permissions} mode="approvals" />
      ) : null}
      {tab === "team-leave" && canLeaveOps ? (
        <OrgLeaveOpsPage permissions={permissions} mode="leave" />
      ) : null}
      {tab === "team-attendance" && canAttendance ? (
        <OrgAttendancePage permissions={permissions} isEmployed={isEmployed} initialTab="team" />
      ) : null}
      {tab === "policies" && canConfigurePolicies ? (
        <OrgPoliciesPage permissions={permissions} view="all" />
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

function PersonDirectoryCard({
  orgSlug,
  href,
  firstName,
  lastName,
  email,
  avatarUrl,
  employeeNumber,
  roleName,
  department,
  designation,
  pending = false,
  employmentStatus,
  highlighted = false,
}: {
  orgSlug: string;
  href: string;
  firstName?: string | null;
  lastName?: string | null;
  email: string;
  avatarUrl?: string | null;
  employeeNumber: string | null;
  roleName: string;
  department: string | null;
  designation?: string | null;
  pending?: boolean;
  employmentStatus?: string;
  highlighted?: boolean;
}) {
  const orgName = readUser()?.memberships?.[0]?.organization.name;
  const displayName = personDisplayName(firstName, lastName, orgName, email) || email;
  const statusLabel =
    employmentStatus && employmentStatus !== "ACTIVE" ? employmentStatus.replace(/_/g, " ") : null;

  return (
    <li>
      <Link className={`people-card${highlighted ? " is-new" : ""}`} to={orgPath(orgSlug, href)}>
        <PersonAvatar
          firstName={firstName}
          lastName={lastName}
          email={email}
          avatarUrl={avatarUrl}
          size="md"
        />
        <div className="people-card-body">
          <div className="people-card-top">
            <strong className="people-card-name">{displayName}</strong>
            <span className={`status-pill${pending ? " is-attention" : ""}`}>
              {pending ? "Pending" : roleName}
            </span>
          </div>
          <p className="people-card-id">{employeeNumber || "No employee ID"}</p>
          <p className="people-card-email">{email}</p>
          <div className="people-card-tags">
            {department ? <span className="people-tag">{department}</span> : null}
            {designation ? <span className="people-tag">{designation}</span> : null}
            {statusLabel ? <span className="people-tag is-muted">{statusLabel}</span> : null}
          </div>
        </div>
      </Link>
    </li>
  );
}

type PeopleRoster = "onboarded" | "onboarding" | "offboarding" | "offboarded";
type PeopleModuleTab = "employees" | "exit";

const EXIT_STAGE_LABEL: Record<string, string> = {
  draft: "Draft",
  acknowledged: "Acknowledged",
  notice: "Notice Period",
  clearance: "Clearance",
  settlement: "Settlement",
  closed: "Closed",
};

const parsePeopleRoster = (value: string | null): PeopleRoster => {
  if (value === "deactivated" || value === "offboarded") return "offboarded";
  if (value === "onboarding") return "onboarding";
  if (value === "offboarding") return "offboarding";
  return "onboarded";
};

function PeopleTab({ orgSlug, permissions }: { orgSlug: string; permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const [searchParams, setSearchParams] = useSearchParams();
  const canInvite = permissions.includes("people.invite");
  const canManagePeople =
    canInvite ||
    permissions.includes("people.edit") ||
    permissions.includes("people.reveal_sensitive");
  const canViewEmployeeDetail = permissions.includes("people.read");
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
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [people, setPeople] = useState<PeopleDirectory | null>(null);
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
  const [moduleTab, setModuleTab] = useState<PeopleModuleTab>(() =>
    canViewExit && searchParams.get("tab") === "exit" ? "exit" : "employees",
  );
  const [exitCaseId, setExitCaseId] = useState(() => searchParams.get("caseId") ?? "");
  const [offboardAction, setOffboardAction] = useState(
    () => searchParams.get("action") === "offboard",
  );
  const [directoryScope, setDirectoryScope] = useState<string | null>(null);
  const loadAbort = useRef<AbortController | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!canManagePeople && roster !== "onboarded") {
      setRoster("onboarded");
      setPage(1);
    }
  }, [canManagePeople, roster]);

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

  const toggleDirectorySort = (column: string) => {
    setPage(1);
    if (sortBy === column) {
      setSortOrder((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }
    setSortBy(column);
    setSortOrder("asc");
  };

  const sortHeader = (column: string, label: string) => {
    const active = sortBy === column;
    return (
      <th aria-sort={active ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}>
        <button
          type="button"
          className={`people-col-sort${active ? " is-active" : ""}`}
          onClick={() => toggleDirectorySort(column)}
        >
          <span>{label}</span>
          <ArrowUpDown size={13} strokeWidth={2.2} aria-hidden />
        </button>
      </th>
    );
  };

  useEffect(() => {
    const next = new URLSearchParams();
    if (moduleTab === "exit") {
      next.set("tab", "exit");
      if (exitCaseId) next.set("caseId", exitCaseId);
      if (offboardAction) next.set("action", "offboard");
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
    setSearchParams(next, { replace: true });
  }, [
    moduleTab,
    exitCaseId,
    offboardAction,
    debouncedSearch,
    departmentFilter,
    designationFilter,
    statusFilter,
    employmentTypeFilter,
    sortBy,
    sortOrder,
    page,
    roster,
    setSearchParams,
  ]);

  const closeInviteModal = () => {
    if (inviting) {
      return;
    }
    setInviteOpen(false);
    setInviteSuccess(null);
  };

  const load = async () => {
    loadAbort.current?.abort();
    const controller = new AbortController();
    loadAbort.current = controller;
    const { signal } = controller;
    const params = new URLSearchParams();
    if (debouncedSearch) params.set("search", debouncedSearch);
    if (departmentFilter) params.set("departmentId", departmentFilter);
    if (designationFilter) params.set("designationId", designationFilter);
    if (statusFilter && roster === "onboarded") params.set("employmentStatus", statusFilter);
    if (employmentTypeFilter && roster !== "onboarding") {
      params.set("employmentType", employmentTypeFilter);
    }
    params.set("sortBy", sortBy);
    params.set("sortOrder", sortOrder);
    params.set("roster", roster);
    params.set("page", String(page));
    params.set("perPage", "20");
    const query = params.toString();

    try {
      const requests: [
        Promise<{ success: true; data: PeopleDirectory }>,
        Promise<{ success: true; data: PeopleOptions }>,
        Promise<{ success: true; data: OrgSetupProgress }> | null,
      ] = [
        api<{ success: true; data: PeopleDirectory }>(
          `/api/org/employees${query ? `?${query}` : ""}`,
          { signal },
        ),
        api<{ success: true; data: PeopleOptions }>("/api/org/employees/options", { signal }),
        canInvite
          ? api<{ success: true; data: OrgSetupProgress }>("/api/org/setup-progress", { signal })
          : null,
      ];
      const [peopleBody, optionsBody, setupBody] = await Promise.all([
        requests[0],
        requests[1],
        requests[2] ?? Promise.resolve(null),
      ]);
      if (signal.aborted) {
        return;
      }
      setPeople(peopleBody.data);
      setDirectoryScope(peopleBody.data.directoryScope ?? null);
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
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        return;
      }
      throw err;
    }
  };

  useEffect(() => {
    setLoading(true);
    void load()
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load people."))
      .finally(() => setLoading(false));
    return () => loadAbort.current?.abort();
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
  const canRevealPhone = Boolean(
    people?.canRevealSensitive ?? permissions.includes("people.reveal_sensitive"),
  );
  const showSetupLoading = canInvite && !optionsReady;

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
          <h1>People</h1>
          {showSetupLoading ? (
            <p className="lede">Loading entity structure…</p>
          ) : setupIncomplete ? null : moduleTab === "exit" ? (
            <p className="lede">Manage resignations, company offboarding, and exit cases</p>
          ) : (
            <p className="lede">
              {canManagePeople
                ? roster === "onboarded"
                  ? `${onboardedTotal} onboarded employee${onboardedTotal === 1 ? "" : "s"}`
                  : roster === "onboarding"
                    ? `${onboardingTotal} onboarding in progress`
                    : roster === "offboarding"
                      ? `${offboardingTotal} offboarding in progress`
                      : `${offboardedTotal} offboarded employee${offboardedTotal === 1 ? "" : "s"}`
                : `${onboardedTotal} employee${onboardedTotal === 1 ? "" : "s"}`}
            </p>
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

      {showSetupLoading ? (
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
        <section className="card people-module-panel">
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
                  onOffboardHandled={() => setOffboardAction(false)}
                  onCaseClosed={() => setExitCaseId("")}
                />
              </Suspense>
            </div>
          ) : (
            <div className="people-module-body people-directory">
              {canManagePeople ? (
                <div className="people-roster-tabs" role="tablist" aria-label="Employee roster">
                  {(
                    [
                      { id: "onboarded", label: "Onboarded", count: onboardedTotal },
                      { id: "onboarding", label: "Onboarding in progress", count: onboardingTotal },
                      {
                        id: "offboarding",
                        label: "Offboarding in progress",
                        count: offboardingTotal,
                      },
                      { id: "offboarded", label: "Offboarded", count: offboardedTotal },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={roster === tab.id}
                      className={`people-chip-tab${roster === tab.id ? " is-active" : ""}`}
                      onClick={() => {
                        setPage(1);
                        setRoster(tab.id);
                        setStatusFilter("");
                        if (tab.id === "onboarding") setEmploymentTypeFilter("");
                      }}
                    >
                      {tab.label}
                      {tab.count ? ` (${tab.count})` : ""}
                    </button>
                  ))}
                </div>
              ) : null}
              <div className={`people-directory-toolbar${filtersOpen ? " is-filters-open" : ""}`}>
                <label className="people-search-pill">
                  <Search size={16} strokeWidth={2} aria-hidden />
                  <input
                    type="search"
                    placeholder="Search employees"
                    value={search}
                    onChange={(event) => {
                      setPage(1);
                      setSearch(event.target.value);
                    }}
                    style={{ paddingLeft: "2rem" }}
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
                    {canManagePeople && roster === "onboarded" ? (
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
              </div>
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
                        <h2>
                          {roster === "offboarding"
                            ? "Offboarding in progress"
                            : roster === "offboarded"
                              ? "Offboarded"
                              : "Employees"}
                        </h2>
                        <span className="people-group-count">
                          {people?.pagination?.total ?? membersOnPage}
                        </span>
                      </div>
                      <div className="data-table-wrap">
                        <table className="data-table people-directory-table">
                          <thead>
                            <tr>
                              {sortHeader("name", "Employee")}
                              {sortHeader("employeeNumber", "ID")}
                              {sortHeader("email", "Email")}
                              {sortHeader("phone", "Phone")}
                              {sortHeader("department", "Department")}
                              {sortHeader("designation", "Job title")}
                              {sortHeader("manager", "Manager")}
                              {canManagePeople ? sortHeader("employmentStatus", "Status") : null}
                              {canManagePeople && canViewEmployeeDetail ? <th>View</th> : null}
                            </tr>
                          </thead>
                          <tbody>
                            {people!.members.map((member) => (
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
                                <td>{member.email}</td>
                                <td className={member.phone ? undefined : "is-empty-cell"}>
                                  {member.phone ? (
                                    <SensitiveField
                                      compact
                                      fieldKey="phone"
                                      label="Phone"
                                      value={member.phone}
                                      masked={fieldIsMasked(member.maskedFields, "phone")}
                                      userId={member.id}
                                      canReveal={canRevealPhone}
                                      revealRequiresReason={fieldRequiresRevealReason(
                                        member.revealRequiresReasonFields,
                                        "phone",
                                      )}
                                    />
                                  ) : (
                                    "—"
                                  )}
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
                                <td
                                  className={member.reportsTo?.name ? undefined : "is-empty-cell"}
                                >
                                  {member.reportsTo?.name || "—"}
                                </td>
                                {canManagePeople ? (
                                  <td>
                                    <div className="people-status-cell">
                                      <span
                                        className={`status-pill people-status-pill${
                                          member.employmentStatus === "exited"
                                            ? " is-attention"
                                            : ""
                                        }`}
                                      >
                                        {member.employmentStatus === "exited"
                                          ? "Offboarded"
                                          : member.employmentStatus.replace(/_/g, " ")}
                                      </span>
                                      {member.openExitCase && canViewExit ? (
                                        <button
                                          type="button"
                                          className="people-exit-chip"
                                          onClick={() => openExitTab(member.openExitCase?.id)}
                                        >
                                          Offboarding ·{" "}
                                          {EXIT_STAGE_LABEL[member.openExitCase.status] ||
                                            member.openExitCase.status.replace(/_/g, " ")}
                                          <ArrowUpRight size={12} strokeWidth={2.2} aria-hidden />
                                        </button>
                                      ) : null}
                                    </div>
                                  </td>
                                ) : null}
                                {canManagePeople && canViewEmployeeDetail ? (
                                  <td>
                                    <Link
                                      className="text-btn"
                                      to={orgPath(orgSlug, `people/${member.id}`)}
                                    >
                                      View
                                    </Link>
                                  </td>
                                ) : null}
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
                      <ul className="people-grid">
                        {people!.pendingInvites.map((invite) => (
                          <PersonDirectoryCard
                            key={invite.id}
                            orgSlug={orgSlug}
                            href={`people/invite/${invite.id}`}
                            firstName={invite.firstName}
                            lastName={invite.lastName}
                            email={invite.email}
                            employeeNumber={invite.employeeNumber}
                            roleName={invite.roleName}
                            department={invite.department}
                            pending
                            highlighted={invite.id === highlightInviteId}
                          />
                        ))}
                      </ul>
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
        <div className="guide-overlay" role="presentation">
          {inviteSuccess ? (
            <div
              className="guide-modal people-invite-modal"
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
              <div className="people-invite-success">
                <CheckCircle2
                  size={44}
                  strokeWidth={2}
                  aria-hidden
                  className="people-invite-success-icon"
                />
                <h2 id="people-invite-success-title">
                  {inviteSuccess.mode === "employed" ? "Employee onboarded" : "Invite sent"}
                </h2>
                <p className="people-invite-success-name">
                  {[inviteSuccess.firstName, inviteSuccess.lastName].filter(Boolean).join(" ")}
                </p>
                <p className="hint">
                  {inviteSuccess.mode === "employed" ? (
                    <>
                      They are now on the employee roster as{" "}
                      <strong>{inviteSuccess.roleName}</strong>
                      {inviteSuccess.department ? (
                        <>
                          {" "}
                          in <strong>{inviteSuccess.department}</strong>
                        </>
                      ) : null}
                      . Next they complete personal details in Profile — the same fields as any new
                      employee.
                    </>
                  ) : (
                    <>
                      An email was sent to <strong>{inviteSuccess.email}</strong>. They&apos;ll
                      complete personal details after joining. Access comes from{" "}
                      <strong>{inviteSuccess.roleName}</strong>
                      {inviteSuccess.department ? (
                        <>
                          {" "}
                          in <strong>{inviteSuccess.department}</strong>
                        </>
                      ) : null}
                      .
                    </>
                  )}
                </p>
              </div>
            </div>
          ) : (
            <form
              className={`guide-modal people-invite-modal${inviting ? " is-busy" : ""}`}
              role="dialog"
              aria-modal="true"
              aria-labelledby="people-invite-title"
              aria-busy={inviting}
              onSubmit={onSubmit}
            >
              {inviting ? (
                <div className="people-invite-busy" aria-hidden>
                  <LoadingMark label="Sending invite" />
                </div>
              ) : null}
              <div className="guide-modal-head">
                <div>
                  <h2 id="people-invite-title">Onboard Employee</h2>
                  <p className="hint">
                    They receive an email invite and complete personal details after joining.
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
              <fieldset className="people-invite-fields" disabled={inviting}>
                <div className="grid-2">
                  <label>
                    <FieldLabel required>First name</FieldLabel>
                    <input
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      required
                    />
                  </label>
                  <label>
                    <FieldLabel required>Last name</FieldLabel>
                    <input
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                      required
                    />
                  </label>
                </div>
                <div className="grid-2">
                  <label>
                    <FieldLabel required>Employee ID</FieldLabel>
                    <input
                      value={employeeNumber}
                      onChange={(e) => setEmployeeNumber(e.target.value)}
                      placeholder="EMP-0001"
                      required
                    />
                  </label>
                  <label>
                    <FieldLabel required>Work email</FieldLabel>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </label>
                </div>
                <div className="grid-2">
                  <label>
                    <FieldLabel required>Department</FieldLabel>
                    <Select
                      value={departmentId}
                      onChange={(nextDept) => {
                        setDepartmentId(nextDept);
                        const nextRole = (options?.designations || []).find(
                          (row) => row.departmentId === nextDept,
                        );
                        setDesignationId(nextRole?.id || "");
                      }}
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
                  </label>
                  <label>
                    <FieldLabel required>Job title</FieldLabel>
                    <span className="field-help">Access comes from this job title.</span>
                    <Select
                      value={designationId}
                      onChange={setDesignationId}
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
                  </label>
                </div>
                <div className="grid-2">
                  <label>
                    <FieldLabel>Employee type</FieldLabel>
                    <Select
                      value={employmentType}
                      onChange={setEmploymentType}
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
                  </label>
                  <label>
                    <FieldLabel>Level</FieldLabel>
                    <Select
                      value={salaryGradeId}
                      onChange={setSalaryGradeId}
                      placeholder="Select level (optional)"
                      options={[
                        { value: "", label: "No level assigned" },
                        ...(options?.salaryGrades || []).map((lvl) => ({
                          value: lvl.id,
                          label: lvl.code ? `${lvl.name} (${lvl.code})` : lvl.name,
                        })),
                      ]}
                    />
                  </label>
                </div>
              </fieldset>
              <div className="form-save-actions">
                <Button
                  type="button"
                  variant="ghost"
                  disabled={inviting}
                  onClick={closeInviteModal}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={inviting} className={inviting ? "is-busy" : ""}>
                  {inviting ? (
                    <>
                      <TypingLoader size="sm" decorative />
                      Sending invite…
                    </>
                  ) : (
                    "Send invite"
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
