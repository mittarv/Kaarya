import { ArrowUpDown, CalendarPlus, RotateCcw, Upload, UserPlus, X } from "lucide-react";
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
import { formatDmy } from "../lib/dates";
import {
  hasForm16Access,
  hasPayrollAccess,
  hasPayrollLockAccess,
  hasReimbursementOpsAccess,
  hasSalaryAccess,
  payrollModuleEnabled,
} from "../lib/finance-access";
import {
  canParticipateInRewards,
  hasRewardsAdminAccess,
  isLeadershipPicker,
  rewardsModuleEnabled,
} from "../lib/rewards-access";
import { biometricModuleEnabled, isModuleEnabled, type ModuleLike } from "../lib/module-access";
import { logout, patchStoredOrg, readUser, workspaceScheme } from "../lib/auth";
import { applyColorScheme } from "../lib/colors";
import { submitHandler } from "../lib/catalog";
import { ORG_DATA_EVENT } from "../lib/org-events";
import { orgPath } from "../lib/paths";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  membershipBySlug,
  readRequestOrganizationId,
  readStoredOrganizationId,
  SELECT_ENTITY_PATH,
  writeStoredOrganizationId,
} from "../lib/org-routes";
import type {
  MissedCheckoutPrompt,
  OrgSetupProgress,
  PeopleDirectory,
  PeopleOptions,
  Workspace,
} from "../lib/types";
import Button from "../ui/Button";
import SearchField from "../ui/SearchField";
import Select from "../ui/Select";
import { PersonAvatar } from "../ui/PersonAvatar";
import OnboardAsEmployee from "../ui/OnboardAsEmployee";
import OrgShell from "../ui/OrgShell";
import MissedCheckoutModal from "../ui/MissedCheckoutModal";
import AdjustLeaveBalanceModal from "../ui/AdjustLeaveBalanceModal";
import BulkOnboardModal from "../ui/BulkOnboardModal";
import RecordLeaveModal from "../ui/RecordLeaveModal";
import OrgBulkCenterAssignModal from "../ui/OrgBulkCenterAssignModal";
import EmployeeOffboardDialog from "../ui/EmployeeOffboardDialog";
import BiometricAttendancePanel from "../ui/BiometricAttendancePanel";
import OrgCenterReportsPage from "./OrgCenterReportsPage";
import OrgAccessPage from "./OrgAccessPage";
import OrgAuditPage from "./OrgAuditPage";
import OrgCompanyPage from "./OrgCompanyPage";
import OrgCompleteProfilePage from "./OrgCompleteProfilePage";
import OrgEmployeePage from "./OrgEmployeePage";
import OrgMySpacePage from "./OrgMySpacePage";
import OrgMyRequestsPage from "./OrgMyRequestsPage";
import OrgOverviewPage from "./OrgOverviewPage";
import OrgProfilePage from "./OrgProfilePage";
import OrgPoliciesPage from "./OrgPoliciesPage";
import CompOffTeamPanel from "./CompOffTeamPanel";
import OrgLeaveOpsPage from "./OrgLeaveOpsPage";
import OrgAttendancePage from "./OrgAttendancePage";
import OrgUnifiedTrackerPage from "./OrgUnifiedTrackerPage";
import { resolveOrgTrackerRoute, withOrgTrackerView } from "../lib/org-tracker-routing";
import OrgMyAttendancePage from "./OrgMyAttendancePage";
import OrgMyLeavePage from "./OrgMyLeavePage";
import OrgSettingsPage from "./OrgSettingsPage";
import OrgKnowledgePage from "./OrgKnowledgePage";
import OrgNotificationsPage from "./OrgNotificationsPage";
import LoadingMark from "../ui/LoadingMark";
import TablePagination from "../ui/TablePagination";
import TypingLoader from "../ui/TypingLoader";
import { personDisplayName } from "../lib/display-name";
import {
  canAdjustLeaveBalance as hasLeaveBalanceAdjustmentAccess,
  canRecordLeaveAction as hasRecordLeaveAccess,
  isAuthorizedModalOpen,
} from "../lib/org-tracker-lifecycle";
import NotFoundPage from "./NotFoundPage";

// const OrgCompliancePage = lazy(() => import("./OrgCompliancePage"));
const OrgExitManagementPage = lazy(() => import("./OrgExitManagementPage"));
const OrgEntityStructurePage = lazy(() => import("./OrgEntityStructurePage"));
const OrgSalaryStructurePage = lazy(() => import("./OrgSalaryStructurePage"));
const OrgMyCompensationPage = lazy(() => import("./OrgMyCompensationPage"));
const OrgReimbursementPage = lazy(() => import("./OrgReimbursementPage"));
const OrgExternalReimbursementFormatPage = lazy(
  () => import("./OrgExternalReimbursementFormatPage"),
);
const OrgMyReimbursementPage = lazy(() => import("./OrgMyReimbursementPage"));
const OrgPayrollPage = lazy(() => import("./OrgPayrollPage"));
const OrgPayrollLocksPage = lazy(() => import("./OrgPayrollLocksPage"));
const OrgMyPayslipsPage = lazy(() => import("./OrgMyPayslipsPage"));
const OrgForm16Page = lazy(() => import("./OrgForm16Page"));
const OrgVoluntaryExitPage = lazy(() => import("./OrgVoluntaryExitPage"));
const OrgRewardsPage = lazy(() => import("./OrgRewardsPage"));
const OrgRewardsAdminPage = lazy(() => import("./OrgRewardsAdminPage"));
const OrgChartPage = lazy(() => import("./OrgChartPage"));
/** Exit / resignation surfaces live under People (ops) and My Space (employees). */
const EXIT_UI_ENABLED = true;

const KNOWN_SECTIONS = new Set([
  "home",
  "profile",
  "compensation",
  "my-reimbursement",
  "my-requests",
  "reimbursement",
  "reimbursement-provider-format",
  "payslips",
  "payroll-runs",
  "payroll-locks",
  "form16",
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
  "notifications",
  "rewards",
  "rewards-admin",
  "center-reports",
  "org-chart",
]);

const SECTION_PERMISSION: Record<string, string> = {
  company: "company.read",
  structure: "structure.view",
  people: "people.read",
  "org-chart": "people.read",
  access: "roles.manage",
  audit: "audit.view",
  settings: "settings.manage",
  overview: "dashboard.view",
  leave: "leave.view",
  attendance: "attendance.view",
  payroll: "compensation.view",
  payslips: "payslip.self.view",
  knowledge: "knowledge.view",
  announcements: "announcements.view",
};

const can = (permissions: string[] | undefined, permission: string) =>
  Boolean(permissions?.includes(permission));

const canAny = (permissions: string[] | undefined, ...checks: string[]) =>
  checks.some((p) => permissions?.includes(p));

const canOpenPeopleDirectory = (permissions: string[] | undefined) =>
  can(permissions, "people.read") ||
  can(permissions, "people.invite") ||
  can(permissions, "people.edit") ||
  can(permissions, "people.reveal_sensitive");

export default function OrgHomePage() {
  const { orgSlug } = useParams<{ orgSlug: string }>();
  return <OrgWorkspacePage key={orgSlug} />;
}

function OrgWorkspacePage() {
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
  const [missedCheckout, setMissedCheckout] = useState<MissedCheckoutPrompt | null>(null);
  const orgId = membership?.organization.id ?? "";
  const showErrorRef = useRef(showError);
  showErrorRef.current = showError;

  const loadWorkspace = async () => {
    const body = await api<{ success: true; data: Workspace }>("/api/org/workspace");
    setWorkspace(body.data);
    if (readRequestOrganizationId() === orgId) {
      applyColorScheme(body.data.organization.colorScheme);
    }
    return body.data;
  };

  const loadMissedCheckout = useCallback(async () => {
    try {
      const body = await api<{ success: true; data: MissedCheckoutPrompt | null }>(
        "/api/org/attendance/missed-checkout",
      );
      setMissedCheckout(body.data ?? null);
    } catch {
      /* keep current prompt state if check fails */
    }
  }, []);

  useEffect(() => {
    if (!orgId) {
      setWorkspaceLoading(false);
      return;
    }
    writeStoredOrganizationId(orgId);
    const pinOpenEntity = () => {
      if (readStoredOrganizationId() !== orgId) writeStoredOrganizationId(orgId);
    };
    window.addEventListener("hrms-auth-change", pinOpenEntity);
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
    return () => window.removeEventListener("hrms-auth-change", pinOpenEntity);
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

  const canPromptMissedCheckout = Boolean(
    workspace &&
    workspace.isEmployed !== false &&
    isModuleEnabled(workspace.modules, "attendance") &&
    section !== "complete-profile",
  );

  useEffect(() => {
    if (!canPromptMissedCheckout) {
      setMissedCheckout(null);
      return;
    }
    void loadMissedCheckout();
  }, [canPromptMissedCheckout, loadMissedCheckout, orgId]);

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
  if (section === "tools") {
    return <Navigate to={navTo("access")} replace />;
  }
  if (section === "company" && !canOpenCompany) {
    return <Navigate to={navTo("")} replace />;
  }
  const canOpenStructure =
    can(permissions, "structure.view") ||
    can(permissions, "structure.manage") ||
    can(permissions, "cost_center.manage") ||
    can(permissions, "revenue_center.manage");
  if (section === "structure" && !canOpenStructure) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "people" && !canOpenPeopleDirectory(permissions)) {
    return <Navigate to={navTo("")} replace />;
  }
  const canOpenKnowledge =
    can(permissions, "knowledge.view") ||
    can(permissions, "knowledge.configure") ||
    can(permissions, "announcements.view") ||
    can(permissions, "people.read");
  const canOpenAnnouncements = can(permissions, "announcements.view");
  const canManageAnnouncements = can(permissions, "announcements.create");
  if (section === "knowledge" && !canOpenKnowledge) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "payroll" && !hasSalaryAccess(permissions)) {
    return <Navigate to={navTo("")} replace />;
  }
  // Compliance module is disabled. Direct /compliance links leave the section.
  if (section === "compliance") {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "announcements" && !canOpenAnnouncements) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "announcements" && !canManageAnnouncements) {
    return <Navigate to={`${navTo("")}?announcements=1`} replace />;
  }
  const payrollOn = payrollModuleEnabled(workspace.modules);
  const reimbursementsOn = isModuleEnabled(workspace.modules, "reimbursements");
  const rewardsOn = rewardsModuleEnabled(workspace.modules);
  const accessOn = isModuleEnabled(workspace.modules, "access");
  const attendanceOn = isModuleEnabled(workspace.modules, "attendance");
  const leaveOn = isModuleEnabled(workspace.modules, "leave");
  const knowledgeOn = isModuleEnabled(workspace.modules, "knowledge");
  const employeesOn = isModuleEnabled(workspace.modules, "employees");
  const timePane = new URLSearchParams(location.search).get("pane");

  if (
    (section === "reimbursement" || section === "reimbursement-provider-format") &&
    (!reimbursementsOn || !hasReimbursementOpsAccess(permissions))
  ) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "my-reimbursement" && !reimbursementsOn) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "payroll-locks" && (!payrollOn || !hasPayrollLockAccess(permissions))) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "payroll-runs" && (!payrollOn || !hasPayrollAccess(permissions))) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "form16" && (!payrollOn || !hasForm16Access(permissions))) {
    return <Navigate to={navTo("")} replace />;
  }
  if (
    (section === "payslips" || section === "compensation" || section === "payroll") &&
    !payrollOn
  ) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "attendance" && !attendanceOn) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "my-attendance" && !attendanceOn) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "my-leave" && !leaveOn) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "access" && !accessOn) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "time-leave" && !attendanceOn && !leaveOn) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "time-leave" && timePane === "holidays" && !attendanceOn) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "leave" && !leaveOn && !attendanceOn) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "knowledge" && !knowledgeOn) {
    return <Navigate to={navTo("")} replace />;
  }
  if (
    section === "center-reports" &&
    !can(permissions, "cost_center.reports") &&
    !can(permissions, "revenue_center.reports")
  ) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "people" && !employeesOn) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "rewards" && !(rewardsOn && canParticipateInRewards(permissions))) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "rewards-admin" && !(rewardsOn && hasRewardsAdminAccess(permissions))) {
    return <Navigate to={navTo("")} replace />;
  }
  const canOpenApprovals =
    (leaveOn && can(permissions, "leave.approve")) ||
    (attendanceOn && can(permissions, "attendance.approve")) ||
    (employeesOn && canAny(permissions, "documents.verify", "people.edit")) ||
    canAny(
      permissions,
      "requests.hr.review",
      "requests.finance.review",
      "requests.types.manage",
      "reimbursement.claims.review",
      "exit.acknowledge",
      "exit.view",
    );
  if (section === "approvals" && !canOpenApprovals) {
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
    section !== "center-reports" &&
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
    workspace.isEmployed !== false && workspace.personalProfileComplete === false;
  if (
    section === "complete-profile" &&
    ((workspace.role === "org_admin" && workspace.isEmployed === false) || !needsPersonalProfile)
  ) {
    return <Navigate to={navTo("")} replace />;
  }
  // First-login profile setup uses a focused full-page layout (no workspace chrome).
  if (section === "complete-profile") {
    return (
      <OrgCompleteProfilePage
        orgName={
          workspace.organization.name || user?.memberships?.[0]?.organization.name || "Kaarya"
        }
      />
    );
  }

  const org = workspace.organization;

  const resolvedUserName = user
    ? personDisplayName(
        user.firstName,
        user.lastName,
        org?.name || user.memberships?.[0]?.organization.name,
        displayName || user.email,
      )
    : displayName;

  const isHrAdmin =
    workspace.role === "hr" || /hr\s*admin/i.test(workspace.access?.roleDetail?.name ?? "");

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
      permissions={permissions}
      isEmployed={workspace.isEmployed !== false}
      rewardsEnabled={rewardsOn}
      payrollEnabled={payrollOn}
      modules={workspace.modules}
      orgBase={navTo("")}
      profilePath={
        membership?.accessMode === "organization_superadmin" && workspace.isEmployed === false
          ? undefined
          : navTo("profile")
      }
      onNavigate={allowNav}
    >
      <MissedCheckoutModal
        prompt={missedCheckout}
        onSubmitted={async () => {
          await loadMissedCheckout();
          window.dispatchEvent(new Event(ORG_DATA_EVENT));
        }}
      />
      {section === "home" ? <OrgMySpacePage workspace={workspace} /> : null}
      {section === "my-requests" ? (
        workspace.isEmployed !== false ? (
          <OrgMyRequestsPage permissions={permissions} />
        ) : (
          <OnboardAsEmployee
            onDismiss={() => navigate(navTo(""))}
            onOnboard={() => navigate(navTo("people"))}
          />
        )
      ) : null}
      {section === "profile" ? (
        <OrgProfilePage
          roleName={workspace.access?.roleDetail?.name || workspace.role}
          permissions={permissions}
          isEmployed={workspace.isEmployed !== false}
          canManageOnboarding={canOpenPeopleDirectory(permissions)}
          onUserNameChange={setDisplayName}
          onDirtyChange={setProfileDirty}
        />
      ) : null}
      {section === "compensation" ? (
        workspace.isEmployed !== false ? (
          <Suspense fallback={<LoadingMark label="Loading compensation" />}>
            <OrgMyCompensationPage />
          </Suspense>
        ) : (
          <OnboardAsEmployee
            onDismiss={() => navigate(navTo(""))}
            onOnboard={() => navigate(navTo("people"))}
          />
        )
      ) : null}
      {section === "my-reimbursement" ? (
        workspace.isEmployed !== false ? (
          <Suspense fallback={<LoadingMark label="Loading reimbursement" />}>
            <OrgMyReimbursementPage />
          </Suspense>
        ) : (
          <OnboardAsEmployee
            onDismiss={() => navigate(navTo(""))}
            onOnboard={() => navigate(navTo("people"))}
          />
        )
      ) : null}
      {section === "rewards" ? (
        workspace.isEmployed !== false ? (
          <Suspense fallback={<LoadingMark label="Loading Rewards & Recognition" />}>
            <OrgRewardsPage isLeadershipPicker={isLeadershipPicker(permissions)} />
          </Suspense>
        ) : (
          <OnboardAsEmployee
            onDismiss={() => navigate(navTo(""))}
            onOnboard={() => navigate(navTo("people"))}
          />
        )
      ) : null}
      {section === "rewards-admin" ? (
        <Suspense fallback={<LoadingMark label="Loading Rewards & Recognition" />}>
          <OrgRewardsAdminPage permissions={permissions} />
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
          leaveEnabled={leaveOn}
          attendanceEnabled={attendanceOn}
          modules={workspace.modules}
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
          timePane === "holidays" && attendanceOn ? (
            <OrgPoliciesPage permissions={permissions} employeeHolidaysOnly />
          ) : leaveOn && (timePane === "requests" || timePane === "balance" || !attendanceOn) ? (
            <OrgMyLeavePage
              permissions={permissions}
              isEmployed
              focus={timePane === "balance" ? "balance" : "requests"}
              onOpenAttendance={() => navigate(navTo("time-leave"))}
            />
          ) : attendanceOn ? (
            <OrgMyAttendancePage
              key={timePane === "comp-off" ? "comp-off" : "attendance"}
              permissions={permissions}
              isEmployed
            />
          ) : null
        ) : (
          <OnboardAsEmployee
            onDismiss={() => navigate(navTo(""))}
            onOnboard={() => navigate(navTo("people"))}
          />
        )
      ) : null}
      {section === "approvals" ? (
        <OrgLeaveOpsPage
          permissions={permissions}
          mode="approvals"
          isEmployed={workspace.isEmployed !== false}
          attendanceEnabled={attendanceOn}
          leaveEnabled={leaveOn}
          employeesEnabled={employeesOn}
          reimbursementsEnabled={reimbursementsOn}
        />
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
          <OrgReimbursementPage permissions={permissions} payrollEnabled={payrollOn} />
        </Suspense>
      ) : null}
      {section === "reimbursement-provider-format" ? (
        <Suspense fallback={<LoadingMark label="Loading provider format" />}>
          <OrgExternalReimbursementFormatPage reimbursementPath={navTo("reimbursement")} />
        </Suspense>
      ) : null}
      {section === "payroll-runs" ? (
        <Suspense fallback={<LoadingMark label="Loading payroll" />}>
          <OrgPayrollPage permissions={permissions} />
        </Suspense>
      ) : null}
      {section === "payroll-locks" ? (
        <Suspense fallback={<LoadingMark label="Loading payroll locks" />}>
          <OrgPayrollLocksPage />
        </Suspense>
      ) : null}
      {section === "form16" ? (
        <Suspense fallback={<LoadingMark label="Loading Form 16" />}>
          <OrgForm16Page permissions={permissions} />
        </Suspense>
      ) : null}
      {section === "center-reports" ? <OrgCenterReportsPage permissions={permissions} /> : null}
      {section === "org-chart" ? (
        <Suspense fallback={<LoadingMark label="Loading organizational chart" />}>
          <OrgChartPage permissions={permissions} orgSlug={slug} />
        </Suspense>
      ) : null}
      {section === "payslips" ? (
        workspace.isEmployed !== false ? (
          <Suspense fallback={<LoadingMark label="Loading payslips" />}>
            <OrgMyPayslipsPage />
          </Suspense>
        ) : (
          <OnboardAsEmployee
            onDismiss={() => navigate(navTo(""))}
            onOnboard={() => navigate(navTo("people"))}
          />
        )
      ) : null}
      {section === "attendance" ? (
        <OrgAttendancePage
          permissions={permissions}
          isEmployed={workspace.isEmployed !== false}
          organizationContextKey={slug}
          initialTab="team"
          opsOnly
          modules={workspace.modules}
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
      {/* Compliance module disabled
      {section === "compliance" ? (
        <Suspense fallback={<TypingLoader label="Loading compliance…" />}>
          <OrgCompliancePage permissions={permissions} />
        </Suspense>
      ) : null}
      */}
      {section === "structure" ? (
        <Suspense fallback={<LoadingMark label="Loading structure" />}>
          <OrgEntityStructurePage permissions={permissions} />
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
      {section === "people" && !personId && !inviteId ? (
        <PeopleTab key={slug} orgSlug={slug} permissions={permissions} />
      ) : null}
      {section === "people" && (personId || inviteId) ? (
        can(permissions, "people.read") || inviteId ? (
          <OrgEmployeePage
            personId={personId}
            inviteId={inviteId}
            permissions={permissions}
            readOnly={new URLSearchParams(location.search).get("view") === "directory"}
            onClose={() => {
              const directory = new URLSearchParams(location.search).get("view") === "directory";
              navigate(directory ? `${navTo("people")}?view=directory` : navTo("people"));
            }}
          />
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
      {section === "notifications" ? <OrgNotificationsPage orgBase={navTo("")} /> : null}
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

function LeaveSection({
  permissions,
  isEmployed = true,
  orgSlug,
  isAdmin = false,
  leaveEnabled = true,
  attendanceEnabled = true,
  modules,
}: {
  permissions: string[];
  isEmployed?: boolean;
  orgSlug: string;
  isAdmin?: boolean;
  leaveEnabled?: boolean;
  attendanceEnabled?: boolean;
  modules?: ReadonlyArray<ModuleLike>;
}) {
  const effectivePermissions = isAdmin
    ? [
        ...new Set([
          ...permissions,
          "leave.view",
          "leave.approve",
          "leave.edit",
          "leave.delete",
          "leave.adjust",
          "leave.create",
          "leave.export",
          "attendance.view",
          "attendance.approve",
          "attendance.correct",
          "attendance.configure",
          "attendance.biometric_manage",
          "policies.configure",
        ]),
      ]
    : permissions;
  // The tracker lists team requests, which the API only serves with leave.view.
  // Approvers without it decide from the Approvals page.
  const canTeamLeave =
    leaveEnabled &&
    (effectivePermissions.includes("leave.view") ||
      effectivePermissions.includes("leave.approve") ||
      effectivePermissions.includes("leave.edit") ||
      effectivePermissions.includes("leave.delete"));
  const canAttendance = attendanceEnabled && effectivePermissions.includes("attendance.view");
  const canBiometric =
    attendanceEnabled &&
    (effectivePermissions.includes("attendance.biometric_manage") ||
      effectivePermissions.includes("attendance.view")) &&
    (modules ? biometricModuleEnabled(modules) : true);
  const canAdjust = hasLeaveBalanceAdjustmentAccess(effectivePermissions, leaveEnabled);
  const canConfigure =
    (leaveEnabled && effectivePermissions.includes("leave.edit")) ||
    effectivePermissions.includes("policies.configure") ||
    effectivePermissions.includes("knowledge.configure") ||
    (attendanceEnabled && effectivePermissions.includes("attendance.configure"));
  const canConfigureLeaveByEmail =
    (effectivePermissions.includes("policies.configure") ||
      effectivePermissions.includes("leave.edit")) &&
    isModuleEnabled(modules, "leave_by_email");
  const canPersonal = Boolean(isEmployed);
  const canRecordLeave = hasRecordLeaveAccess(effectivePermissions, leaveEnabled);
  const [recordOpen, setRecordOpen] = useState(false);
  const [recordFromTracker, setRecordFromTracker] = useState(false);
  const [recordContext, setRecordContext] = useState<{
    membershipId: string;
    label: string;
    date: string;
  } | null>(null);
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustContext, setAdjustContext] = useState<{
    membershipId: string;
    label: string;
  } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [trackerRefreshSignal, setTrackerRefreshSignal] = useState(0);
  useEffect(() => {
    setRecordOpen(false);
    setRecordFromTracker(false);
    setRecordContext(null);
    setAdjustOpen(false);
    setAdjustContext(null);
  }, [orgSlug]);
  useEffect(() => {
    if (!canRecordLeave) {
      setRecordOpen(false);
      setRecordFromTracker(false);
      setRecordContext(null);
    }
    if (!canAdjust) {
      setAdjustOpen(false);
      setAdjustContext(null);
    }
  }, [canRecordLeave, canAdjust]);
  type OpsTab = "unified-tracker" | "biometric" | "comp-off" | "configuration";
  const canUnified = canTeamLeave || canAttendance;
  const tabs: Array<{ id: OpsTab; label: string; show: boolean }> = [
    {
      id: "unified-tracker",
      label: "Leave & Attendance",
      show: canUnified,
    },
    { id: "biometric", label: "Biometric (eSSL)", show: canBiometric },
    { id: "comp-off", label: "Comp Off", show: canTeamLeave },
    { id: "configuration", label: "Configuration", show: canConfigure },
  ];
  const visible = tabs.filter((item) => item.show);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const trackerRoute = resolveOrgTrackerRoute(requestedTab, searchParams.get("tracker"), {
    attendance: canAttendance,
    leave: canTeamLeave,
  });
  if (requestedTab === "payroll-locks" && hasPayrollLockAccess(effectivePermissions)) {
    return <Navigate to={orgPath(orgSlug, "payroll-locks")} replace />;
  }
  const defaultTab: OpsTab = canUnified
    ? "unified-tracker"
    : canBiometric
      ? "biometric"
      : "configuration";
  const tab: OpsTab =
    visible.find((item) => item.id === trackerRoute.tab)?.id ?? visible[0]?.id ?? defaultTab;
  const trackerView = trackerRoute.tracker ?? (canAttendance ? "attendance" : "leave");
  const trackerLocationRef = useRef(`${tab}|${trackerRoute.tracker ?? ""}`);
  useEffect(() => {
    const nextLocation = `${tab}|${trackerRoute.tracker ?? ""}`;
    if (trackerLocationRef.current !== nextLocation) {
      if (recordFromTracker) {
        setRecordOpen(false);
        setRecordFromTracker(false);
        setRecordContext(null);
      }
      setAdjustOpen(false);
      setAdjustContext(null);
      trackerLocationRef.current = nextLocation;
    }
  }, [tab, trackerRoute.tracker, recordFromTracker]);
  useEffect(() => {
    if (tab !== "unified-tracker" || !trackerRoute.tracker) return;
    if (
      requestedTab === "attendance-tracker" ||
      requestedTab === "leave-tracker" ||
      searchParams.get("tab") !== "unified-tracker" ||
      searchParams.get("tracker") !== trackerRoute.tracker
    ) {
      setSearchParams(
        (current) => {
          const params = new URLSearchParams(current);
          params.set("tab", "unified-tracker");
          params.set("tracker", trackerRoute.tracker!);
          return params;
        },
        { replace: true },
      );
    }
  }, [tab, requestedTab, searchParams, trackerRoute.tracker, setSearchParams]);
  const setTab = (next: OpsTab) =>
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        params.set("tab", next);
        if (next !== "unified-tracker") params.delete("tracker");
        return params;
      },
      { replace: true },
    );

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
      <header className="la-page-head has-title-row">
        <div className="la-page-head-title-row">
          <h1>Leave & Attendance</h1>
          {canRecordLeave ? (
            <div className="la-page-head-actions">
              <Button
                type="button"
                onClick={() => {
                  setRecordContext(null);
                  setRecordFromTracker(false);
                  setRecordOpen(true);
                }}
              >
                <CalendarPlus size={16} strokeWidth={2.2} aria-hidden />
                Record Leave
              </Button>
            </div>
          ) : null}
        </div>
        <p className="lede">
          Track leave and attendance, adjust balances, and configure leave types and shifts.
        </p>
      </header>
      <RecordLeaveModal
        open={isAuthorizedModalOpen(recordOpen, canRecordLeave)}
        organizationContextKey={orgSlug}
        onClose={() => {
          setRecordOpen(false);
          setRecordFromTracker(false);
          setRecordContext(null);
        }}
        onRecorded={() => {
          setRefreshKey((current) => current + 1);
          setTrackerRefreshSignal((current) => current + 1);
        }}
        initialEmployee={
          recordContext
            ? { membershipId: recordContext.membershipId, label: recordContext.label }
            : undefined
        }
        initialDate={recordContext?.date ?? ""}
        lockEmployee={Boolean(recordContext)}
      />
      <AdjustLeaveBalanceModal
        open={isAuthorizedModalOpen(adjustOpen, canAdjust)}
        organizationContextKey={orgSlug}
        onClose={() => {
          setAdjustOpen(false);
          setAdjustContext(null);
        }}
        onAdjusted={() => {
          setRefreshKey((current) => current + 1);
          setTrackerRefreshSignal((current) => current + 1);
        }}
        initialEmployee={adjustContext ?? undefined}
      />
      <div className="leave-attendance-toolbar">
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
        {tab === "unified-tracker" && canAttendance && canTeamLeave ? (
          <div
            className="la-segment unified-tracker-toggle"
            role="tablist"
            aria-label="Attendance and Leave tracker view"
          >
            {(
              [
                ["attendance", "Attendance Tracker"],
                ["leave", "Leave Tracker"],
              ] as const
            ).map(([view, label]) => (
              <button
                key={view}
                type="button"
                role="tab"
                aria-selected={trackerView === view}
                className={`la-segment-btn${trackerView === view ? " is-active" : ""}`}
                onClick={() => {
                  if (view === trackerView) return;
                  setSearchParams((current) => withOrgTrackerView(current, view));
                }}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
      </div>
      {tab === "unified-tracker" && canUnified ? (
        <OrgUnifiedTrackerPage
          permissions={effectivePermissions}
          isEmployed={isEmployed}
          organizationContextKey={orgSlug}
          modules={modules}
          recordLeaveOpen={recordOpen}
          refreshSignal={trackerRefreshSignal}
          trackerView={trackerView}
          canViewLeave={canTeamLeave}
          canAdjustLeaveBalance={canAdjust}
          onAdjustLeaveBalance={(context) => {
            setAdjustContext(context ?? null);
            setAdjustOpen(true);
          }}
          onRecordLeave={
            canRecordLeave
              ? (context) => {
                  setRecordFromTracker(true);
                  setRecordContext(context);
                  setRecordOpen(true);
                }
              : undefined
          }
        />
      ) : null}
      {tab === "biometric" && canBiometric ? (
        <BiometricAttendancePanel key={refreshKey} permissions={effectivePermissions} />
      ) : null}
      {tab === "comp-off" && canTeamLeave ? (
        <CompOffTeamPanel
          key={refreshKey}
          mode="tracker"
          canApprove={effectivePermissions.includes("leave.approve")}
        />
      ) : null}
      {tab === "configuration" && canConfigure ? (
        <OrgPoliciesPage
          permissions={effectivePermissions}
          view="configuration"
          embedded
          leaveByEmailEnabled={canConfigureLeaveByEmail}
        />
      ) : null}
    </div>
  );
}

type PeopleRoster = "onboarded" | "onboarding" | "offboarding" | "offboarded";
type PeopleModuleTab = "employees" | "exit";
const PEOPLE_PAGE_SIZE = 10;

const parsePeopleRoster = (value: string | null): PeopleRoster => {
  if (value === "deactivated" || value === "offboarded") return "offboarded";
  if (value === "onboarding") return "onboarding";
  if (value === "offboarding") return "offboarding";
  return "onboarded";
};

function PeopleTab({ orgSlug, permissions }: { orgSlug: string; permissions: string[] }) {
  const navigate = useNavigate();
  const { showError, showSuccess } = useAppSnackbar();
  const [searchParams, setSearchParams] = useSearchParams();
  const employeeDirectory = searchParams.get("view") === "directory";
  const canInvite = permissions.includes("people.invite");
  const canBulkOnboard = permissions.includes("people.bulk_onboard");
  const canViewImportHistory = permissions.includes("people.import_history");
  const canManagePeople =
    canInvite ||
    canBulkOnboard ||
    permissions.includes("people.edit") ||
    permissions.includes("people.reveal_sensitive");
  const canViewEmployeeDetail = permissions.includes("people.read");
  const canAssignCenters = permissions.includes("centers.assign");
  const canViewExit = EXIT_UI_ENABLED && permissions.includes("exit.view");
  const canCreateOffboard = EXIT_UI_ENABLED && permissions.includes("exit.create_offboarding");
  const canOffboardImmediately = permissions.includes("exit.bypass_offboarding");
  const canManageRoster = canInvite || canBulkOnboard || permissions.includes("people.edit");
  const [selectedMemberIds, setSelectedMemberIds] = useState<Set<string>>(() => new Set());
  const [bulkAssignOpen, setBulkAssignOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [bulkOnboardOpen, setBulkOnboardOpen] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [employeeNumber, setEmployeeNumber] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [employmentType, setEmploymentType] = useState("");
  const [salaryGradeId, setSalaryGradeId] = useState("");
  const [businessUnitId, setBusinessUnitId] = useState("");
  const [businessUnitCustom, setBusinessUnitCustom] = useState("");
  const [reportsToMembershipId, setReportsToMembershipId] = useState("");
  const [joinedOn, setJoinedOn] = useState("");
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [directoryOptions, setDirectoryOptions] = useState<Pick<
    PeopleOptions,
    "departments" | "designations"
  > | null>(null);
  const [directoryError, setDirectoryError] = useState("");
  const [filtersError, setFiltersError] = useState(false);
  const [directoryRetry, setDirectoryRetry] = useState(0);
  const [filtersRetry, setFiltersRetry] = useState(0);
  const [people, setPeople] = useState<PeopleDirectory | null>(null);
  const [loading, setLoading] = useState(true);
  const [directoryBusy, setDirectoryBusy] = useState(false);
  const [inviteReady, setInviteReady] = useState<boolean | null>(null);
  const [search, setSearch] = useState(() => searchParams.get("search") ?? "");
  const [filterDepartmentId, setFilterDepartmentId] = useState(
    () => searchParams.get("departmentId") ?? "",
  );
  const [filterDesignationId, setFilterDesignationId] = useState(
    () => searchParams.get("designationId") ?? "",
  );
  const [highlightId, setHighlightId] = useState(() => searchParams.get("highlight") ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState(() =>
    (searchParams.get("search") ?? "").trim(),
  );
  const [sortBy, setSortBy] = useState(() => searchParams.get("sortBy") ?? "name");
  const [sortOrder, setSortOrder] = useState<"asc" | "desc">(() =>
    searchParams.get("sortOrder") === "desc" ? "desc" : "asc",
  );
  const [page, setPage] = useState(() =>
    Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1),
  );
  const [roster, setRoster] = useState<PeopleRoster>(() =>
    employeeDirectory || !canManagePeople
      ? "onboarded"
      : parsePeopleRoster(searchParams.get("roster")),
  );
  const canOpenExit = canViewExit || canCreateOffboard || canManageRoster;
  const showOffboardColumn = canCreateOffboard && !employeeDirectory && roster === "onboarded";
  const [employeeToOffboard, setEmployeeToOffboard] = useState<{
    membershipId: string;
    name: string;
  } | null>(null);
  const [moduleTab, setModuleTab] = useState<PeopleModuleTab>(() => {
    if (employeeDirectory || !canOpenExit) return "employees";
    return searchParams.get("tab") === "exit" || searchParams.get("action") === "offboard"
      ? "exit"
      : "employees";
  });
  const [exitCaseId, setExitCaseId] = useState(() => searchParams.get("caseId") ?? "");
  const [offboardAction, setOffboardAction] = useState(
    () => searchParams.get("action") === "offboard",
  );
  const [offboardMembershipId, setOffboardMembershipId] = useState(
    () => searchParams.get("membershipId") ?? "",
  );
  const [exitRoster, setExitRoster] = useState<"cases" | "offboarding" | "offboarded">(() => {
    const rosterParam = searchParams.get("roster");
    if (rosterParam === "offboarded" || rosterParam === "deactivated") return "offboarded";
    if (rosterParam === "offboarding") return "offboarding";
    return "cases";
  });
  const [inviteEmails, setInviteEmails] = useState<Record<string, string>>({});
  const [inviteActionId, setInviteActionId] = useState<string | null>(null);
  const [directoryScope, setDirectoryScope] = useState<string | null>(null);
  const loadAbort = useRef<AbortController | null>(null);
  const directoryReady = useRef(false);
  const directoryRequest = useRef(0);

  const formatPeopleDate = (value: string | Date | null | undefined) => {
    if (!value) return "—";
    const date = typeof value === "string" ? new Date(value) : value;
    return Number.isNaN(date.getTime()) ? String(value) : formatDmy(date);
  };

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!highlightId || !people?.members.some((member) => member.membershipId === highlightId)) {
      return;
    }
    const timer = window.setTimeout(() => setHighlightId(""), 2000);
    return () => window.clearTimeout(timer);
  }, [highlightId, people]);

  useEffect(() => {
    if (employeeDirectory) {
      setModuleTab("employees");
      setOffboardAction(false);
      setExitCaseId("");
    }
    if ((employeeDirectory || !canManagePeople) && roster !== "onboarded") {
      setRoster("onboarded");
      setPage(1);
    }
  }, [canManagePeople, employeeDirectory, roster]);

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

  useEffect(() => {
    setSelectedMemberIds(new Set());
  }, [page, roster, debouncedSearch, filterDepartmentId, filterDesignationId]);

  const currentMembers = people?.members ?? [];
  const currentEligibleIds = currentMembers.map((m) => m.membershipId).filter(Boolean) as string[];
  const isAllSelected =
    currentEligibleIds.length > 0 && currentEligibleIds.every((id) => selectedMemberIds.has(id));
  const isSomeSelected =
    currentEligibleIds.some((id) => selectedMemberIds.has(id)) && !isAllSelected;

  const toggleSelectMember = (id: string) => {
    setSelectedMemberIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleSelectAll = () => {
    setSelectedMemberIds((prev) => {
      const next = new Set(prev);
      if (isAllSelected) {
        currentEligibleIds.forEach((id) => next.delete(id));
      } else {
        currentEligibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  // Once the directory has loaded, leave the onboarding roster if nobody is in it;
  // the tab is hidden in that case, so stay on the onboarded list.
  const onboardingCount = people
    ? (people.onboardingTotal ?? people.pendingInvites?.length ?? 0)
    : null;
  useEffect(() => {
    if (onboardingCount !== null && roster === "onboarding" && onboardingCount === 0) {
      setRoster("onboarded");
      setPage(1);
    }
  }, [onboardingCount, roster]);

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
      <th
        className={column === "name" ? "employee-table-heading-first" : undefined}
        aria-sort={active ? (sortOrder === "asc" ? "ascending" : "descending") : "none"}
      >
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
    if (employeeDirectory || !canOpenExit) return;
    if (searchParams.get("tab") !== "exit" && searchParams.get("action") !== "offboard") return;
    setModuleTab("exit");
    setExitCaseId(searchParams.get("caseId") ?? "");
    setOffboardAction(searchParams.get("action") === "offboard");
    setOffboardMembershipId(searchParams.get("membershipId") ?? "");
  }, [searchParams, canOpenExit, employeeDirectory]);

  useEffect(() => {
    const directoryView = searchParams.get("view") === "directory";
    const urlWantsExit =
      !directoryView &&
      (searchParams.get("tab") === "exit" || searchParams.get("action") === "offboard");
    if (urlWantsExit && moduleTab !== "exit") return;

    const next = new URLSearchParams();
    if (directoryView) next.set("view", "directory");
    if (highlightId) next.set("highlight", highlightId);
    if (moduleTab === "exit" && !directoryView) {
      next.set("tab", "exit");
      if (exitCaseId) next.set("caseId", exitCaseId);
      if (offboardAction) next.set("action", "offboard");
      if (offboardMembershipId) next.set("membershipId", offboardMembershipId);
      if (exitRoster === "offboarding" || exitRoster === "offboarded") {
        next.set("roster", exitRoster);
      }
    } else {
      if (debouncedSearch) next.set("search", debouncedSearch);
      if (filterDepartmentId) next.set("departmentId", filterDepartmentId);
      if (filterDesignationId) next.set("designationId", filterDesignationId);
      if (sortBy !== "name") next.set("sortBy", sortBy);
      if (sortOrder !== "asc") next.set("sortOrder", sortOrder);
      if (!directoryView && roster !== "onboarded") next.set("roster", roster);
      if (page > 1) next.set("page", String(page));
    }
    if (next.toString() === searchParams.toString()) return;
    setSearchParams(next, { replace: true });
  }, [
    searchParams,
    moduleTab,
    exitCaseId,
    offboardAction,
    offboardMembershipId,
    exitRoster,
    debouncedSearch,
    filterDepartmentId,
    filterDesignationId,
    sortBy,
    sortOrder,
    page,
    roster,
    highlightId,
    setSearchParams,
  ]);

  const closeInviteModal = () => {
    if (inviting) {
      return;
    }
    setInviteOpen(false);
    setBusinessUnitId("");
    setBusinessUnitCustom("");
  };

  const load = async () => {
    loadAbort.current?.abort();
    const controller = new AbortController();
    loadAbort.current = controller;
    const { signal } = controller;
    const params = new URLSearchParams();
    if (debouncedSearch) params.set("search", debouncedSearch);
    if (filterDepartmentId) params.set("departmentId", filterDepartmentId);
    if (filterDesignationId) params.set("designationId", filterDesignationId);
    params.set("sortBy", sortBy);
    params.set("sortOrder", sortOrder);
    params.set("roster", roster);
    params.set("page", String(page));
    params.set("perPage", String(PEOPLE_PAGE_SIZE));
    if (highlightId) params.set("membershipId", highlightId);
    const query = params.toString();

    try {
      const peopleBody = await api<{ success: true; data: PeopleDirectory }>(
        "/api/org/employees?" + query,
        { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) },
      );
      if (signal.aborted) return;
      setPeople(peopleBody.data);
      setDirectoryScope(peopleBody.data.directoryScope ?? null);
      directoryReady.current = true;
    } catch (err) {
      if (signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
        return;
      }
      throw err;
    }
  };

  const refreshPeopleOptions = useCallback(async (signal?: AbortSignal) => {
    const optionsBody = await api<{ success: true; data: PeopleOptions }>(
      "/api/org/employees/options",
      { signal },
    );
    if (signal?.aborted) return;
    setOptions(optionsBody.data);
    setDepartmentId((current) => current || optionsBody.data.departments[0]?.id || "");
    const def = optionsBody.data.employeeTypes?.find((type) => type.isDefault);
    if (def) {
      setEmploymentType((curr) => {
        const lower = curr?.trim().toLowerCase();
        return !curr || lower === "user" || lower === "employee" ? def.name : curr;
      });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setFiltersError(false);
    void api<{ success: true; data: Pick<PeopleOptions, "departments" | "designations"> }>(
      "/api/org/employees/filter-options",
      { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) },
    )
      .then((body) => {
        if (!signal.aborted) setDirectoryOptions(body.data);
      })
      .catch(() => {
        if (!signal.aborted) setFiltersError(true);
      });
    return () => controller.abort();
  }, [orgSlug, filtersRetry]);

  useEffect(() => {
    if (!canInvite || employeeDirectory) return;
    const controller = new AbortController();
    const { signal } = controller;
    void refreshPeopleOptions(signal).catch(() => undefined);
    void api<{ success: true; data: OrgSetupProgress }>("/api/org/setup-progress", { signal })
      .then(() => {
        if (!signal.aborted) setInviteReady(true);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [canInvite, employeeDirectory, orgSlug, refreshPeopleOptions]);

  useEffect(() => {
    const requestId = ++directoryRequest.current;
    setDirectoryError("");
    if (directoryReady.current) setDirectoryBusy(true);
    else setLoading(true);
    void load()
      .catch((err) => {
        if (directoryRequest.current !== requestId) return;
        const message = err instanceof Error ? err.message : "Could not load people.";
        setDirectoryError(message);
        if (directoryReady.current) showError(message);
      })
      .finally(() => {
        if (directoryRequest.current !== requestId) return;
        setLoading(false);
        setDirectoryBusy(false);
      });
    return () => loadAbort.current?.abort();
  }, [
    showError,
    orgSlug,
    directoryRetry,
    debouncedSearch,
    filterDepartmentId,
    filterDesignationId,
    sortBy,
    sortOrder,
    page,
    roster,
    highlightId,
  ]);

  const OTHER_BUSINESS_UNIT = "__other__";

  const onSubmit = submitHandler(async () => {
    if (!businessUnitId) {
      throw new Error("Business unit is required.");
    }
    const isOtherBusinessUnit = businessUnitId === OTHER_BUSINESS_UNIT;
    const trimmedCustomBusinessUnit = businessUnitCustom.trim();
    if (isOtherBusinessUnit && !trimmedCustomBusinessUnit) {
      throw new Error("Enter a custom business unit name.");
    }
    setInviting(true);
    try {
      await api<{
        success: true;
        message: string;
        data: { mode?: "invited" | "employed"; id?: string; membershipId?: string };
      }>("/api/org/employees/invite", {
        method: "POST",
        body: JSON.stringify({
          email,
          firstName,
          lastName: lastName.trim(),
          employeeNumber,
          departmentId,
          designationId,
          employmentType: employmentType.trim() || null,
          salaryGradeId: salaryGradeId || null,
          ...(isOtherBusinessUnit
            ? { businessUnitCustom: trimmedCustomBusinessUnit }
            : { businessUnitId }),
          reportsToMembershipId: reportsToMembershipId || null,
          joinedOn,
        }),
      });
      setRoster("onboarded");
      setPage(1);
      setInviteOpen(false);
      showSuccess("Employee added", `An onboarding invitation was sent to ${email.trim()}.`);
      setEmail("");
      setFirstName("");
      setLastName("");
      setEmployeeNumber("");
      setSalaryGradeId("");
      setBusinessUnitId("");
      setBusinessUnitCustom("");
      setReportsToMembershipId("");
      setJoinedOn("");
      void load().catch(() => undefined);
    } finally {
      setInviting(false);
    }
  }, showError);

  const filterOptions = directoryOptions ?? options;
  const hasDepartments = Boolean(filterOptions?.departments.length);
  const configuredEmployeeTypes = (options?.employeeTypes ?? []).filter((type) => {
    const lower = type.name.trim().toLowerCase();
    return lower !== "user" && lower !== "employee";
  });
  const rolesForDepartment = (options?.designations || []).filter(
    (row) => row.departmentId === departmentId,
  );
  const hasJobRoles = Boolean(filterOptions?.designations.length);
  const canOpenInvite = options !== null && hasDepartments && hasJobRoles && inviteReady !== false;
  const inviteFromQuery = useRef(false);
  useEffect(() => {
    if (inviteFromQuery.current) return;
    if (searchParams.get("invite") !== "1" || !canInvite || !canOpenInvite) return;
    inviteFromQuery.current = true;
    setInviteOpen(true);
  }, [searchParams, canInvite, canOpenInvite]);
  const optionsReady = filterOptions !== null;
  const setupIncomplete = Boolean(
    !employeeDirectory && canInvite && optionsReady && (!hasDepartments || !hasJobRoles),
  );
  const membersOnPage = people?.members.length ?? 0;
  const onboardedTotal = people?.onboardedTotal ?? people?.activeTotal ?? 0;
  const onboardingTotal = people?.onboardingTotal ?? people?.pendingInvites?.length ?? 0;
  const resultTotal = people?.pagination?.total ?? 0;
  const totalPages = people?.pagination?.totalPages ?? 1;
  useEffect(() => {
    if (page > totalPages) setPage(Math.max(1, totalPages));
  }, [page, totalPages]);
  const isEmpty = roster === "onboarding" ? resultTotal === 0 : membersOnPage === 0;
  const isDataLoading = loading;

  const openExitTab = (caseId?: string, initiateOffboard = false, membershipId = "") => {
    if (!canOpenExit) return;
    setModuleTab("exit");
    setExitCaseId(caseId ?? "");
    setOffboardAction(initiateOffboard);
    setOffboardMembershipId(membershipId);
  };

  const resendPendingInvite = async (inviteId: string, fallbackEmail: string) => {
    const email = (inviteEmails[inviteId] ?? fallbackEmail).trim();
    if (!email) {
      showError("Enter an email address before resending.");
      return;
    }
    setInviteActionId(inviteId);
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/org/employees/invites/${inviteId}/resend`,
        { method: "POST", body: JSON.stringify({ email }) },
      );
      showSuccess(body.message);
      setInviteEmails((current) => ({ ...current, [inviteId]: email }));
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not resend the invitation.");
    } finally {
      setInviteActionId(null);
    }
  };

  const cancelPendingInvite = async (inviteId: string) => {
    setInviteActionId(inviteId);
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/org/employees/invites/${inviteId}`,
        { method: "DELETE" },
      );
      showSuccess(body.message);
      await load();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel the invitation.");
    } finally {
      setInviteActionId(null);
    }
  };

  return (
    <div className="org-stack people-page">
      <header className={`people-page-head${moduleTab === "exit" ? " offboarding-flow" : ""}`}>
        <div>
          <h1>{employeeDirectory ? "People directory" : "Employees"}</h1>
          {isDataLoading && !employeeDirectory ? (
            <p className="lede">Loading employees…</p>
          ) : setupIncomplete || employeeDirectory ? null : moduleTab === "exit" ? (
            <p className="lede">Manage voluntary exits and company-initiated offboarding.</p>
          ) : (
            <p className="lede">Manage and view all employees across your organization.</p>
          )}
        </div>
      </header>

      {!employeeDirectory && directoryScope && directoryScope !== "ORGANIZATION" ? (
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

      {isDataLoading ? (
        <LoadingMark label={employeeDirectory ? "Loading People directory" : "Loading Employees"} />
      ) : !people && directoryError ? (
        <div className="callout" role="alert">
          <p>{directoryError}</p>
          <Button
            type="button"
            variant="ghost"
            onClick={() => setDirectoryRetry((count) => count + 1)}
          >
            Try again
          </Button>
        </div>
      ) : setupIncomplete ? (
        <section className="people-setup-gate" aria-label="People setup required">
          <div className="struct-empty-panel is-setup-gate">
            {!hasDepartments ? (
              <>
                <h3>Departments required</h3>
                <p>
                  Job titles belong to a department, and every employee needs a job title when you
                  onboard them. A platform administrator adds departments in Superadmin under Entity
                  structure.
                </p>
              </>
            ) : (
              <>
                <h3>Job titles required</h3>
                <p>
                  Every employee needs a job title. A platform administrator adds job titles in
                  Superadmin under Entity structure.
                </p>
              </>
            )}
          </div>
        </section>
      ) : (
        <>
          {!employeeDirectory && (canInvite || canOpenExit) ? (
            <div className="people-tabs-bar" role="tablist" aria-label="Employee management">
              <button
                type="button"
                role="tab"
                aria-selected={moduleTab === "employees" && roster !== "onboarding"}
                className={`people-tab-pill ${moduleTab === "employees" && roster !== "onboarding" ? "is-active" : ""}`}
                onClick={() => {
                  setModuleTab("employees");
                  setPage(1);
                  setRoster("onboarded");
                  setExitCaseId("");
                  setOffboardAction(false);
                }}
              >
                Onboarded ({onboardedTotal})
              </button>
              {canInvite && onboardingTotal > 0 ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={moduleTab === "employees" && roster === "onboarding"}
                  className={`people-tab-pill ${moduleTab === "employees" && roster === "onboarding" ? "is-active" : ""}`}
                  onClick={() => {
                    setModuleTab("employees");
                    setPage(1);
                    setRoster("onboarding");
                    setExitCaseId("");
                    setOffboardAction(false);
                  }}
                >
                  Onboarding in progress ({onboardingTotal})
                </button>
              ) : null}
              {canOpenExit ? (
                <button
                  type="button"
                  role="tab"
                  aria-selected={moduleTab === "exit"}
                  className={`people-tab-pill ${moduleTab === "exit" ? "is-active" : ""}`}
                  onClick={() => openExitTab()}
                >
                  Initiate Offboarding
                </button>
              ) : null}
            </div>
          ) : null}

          <section
            className={`card people-module-panel${loading ? " is-refreshing" : ""}`}
            aria-busy={loading}
          >
            {moduleTab === "exit" && canOpenExit ? (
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
              <div
                className={`people-module-body people-directory${directoryBusy ? " is-refreshing" : ""}`}
                aria-busy={directoryBusy}
              >
                {roster !== "onboarding" || onboardingTotal > 0 || Boolean(search) || canInvite ? (
                  <div className="people-directory-toolbar">
                    <SearchField
                      aria-label="Search employees"
                      placeholder="Search employees"
                      autoComplete="off"
                      value={search}
                      onChange={(event) => {
                        setPage(1);
                        setSearch(event.target.value);
                      }}
                    />
                    {filterOptions && roster !== "onboarding" ? (
                      <>
                        <Select
                          compact
                          searchable
                          className="people-directory-filter"
                          aria-label="Filter by department"
                          value={filterDepartmentId}
                          onChange={(value) => {
                            setPage(1);
                            setFilterDepartmentId(value);
                            if (
                              filterDesignationId &&
                              !filterOptions.designations.some(
                                (row) =>
                                  row.id === filterDesignationId &&
                                  (!value || !row.departmentId || row.departmentId === value),
                              )
                            ) {
                              setFilterDesignationId("");
                            }
                          }}
                          options={[
                            { value: "", label: "All departments" },
                            ...filterOptions.departments.map((row) => ({
                              value: row.id,
                              label: row.name,
                            })),
                          ]}
                        />
                        <Select
                          compact
                          searchable
                          className="people-directory-filter"
                          aria-label="Filter by job title"
                          value={filterDesignationId}
                          onChange={(value) => {
                            setPage(1);
                            setFilterDesignationId(value);
                          }}
                          options={[
                            { value: "", label: "All job titles" },
                            ...filterOptions.designations
                              .filter(
                                (row) =>
                                  !filterDepartmentId ||
                                  !row.departmentId ||
                                  row.departmentId === filterDepartmentId,
                              )
                              .map((row) => ({ value: row.id, label: row.name })),
                          ]}
                        />
                      </>
                    ) : null}
                    {search.trim() || filterDepartmentId || filterDesignationId ? (
                      <Button
                        type="button"
                        variant="ghost"
                        className="people-directory-reset"
                        onClick={() => {
                          setSearch("");
                          setFilterDepartmentId("");
                          setFilterDesignationId("");
                          setPage(1);
                        }}
                      >
                        <RotateCcw size={15} aria-hidden />
                        Reset filters
                      </Button>
                    ) : null}
                    {filtersError && !options ? (
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setFiltersRetry((count) => count + 1)}
                      >
                        Retry filters
                      </Button>
                    ) : null}
                    {!employeeDirectory &&
                    (canInvite || canBulkOnboard) &&
                    (roster === "onboarded" || roster === "onboarding") ? (
                      <div className="people-toolbar-actions">
                        {canBulkOnboard ? (
                          <Button
                            type="button"
                            variant="ghost"
                            className="people-toolbar-action-btn is-bulk"
                            onClick={() => setBulkOnboardOpen(true)}
                          >
                            <Upload size={16} strokeWidth={2.2} aria-hidden />
                            <span>Bulk Upload</span>
                          </Button>
                        ) : null}
                        {canInvite ? (
                          <Button
                            type="button"
                            className="people-toolbar-action-btn is-invite"
                            onClick={() => {
                              setInviteOpen(true);
                              void refreshPeopleOptions().catch(() => undefined);
                            }}
                            disabled={!canOpenInvite}
                          >
                            <UserPlus size={16} strokeWidth={2.2} aria-hidden />
                            <span>Onboard Employee</span>
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {loading ? (
                  <LoadingMark label="Loading people" />
                ) : isEmpty ? (
                  <div className="struct-empty-panel">
                    <h3>
                      {roster === "onboarding"
                        ? "No pending invitations"
                        : roster === "offboarded"
                          ? "No offboarded employees"
                          : roster === "offboarding"
                            ? "No offboarding in progress"
                            : "No employees yet"}
                    </h3>
                    <p>
                      {roster === "offboarded"
                        ? "Offboarded employees appear here and are excluded from active headcount."
                        : roster === "offboarding"
                          ? "Voluntary exit and offboarding cases in progress appear here."
                          : !employeeDirectory && canInvite && canOpenInvite
                            ? "Use Onboard Employee to add your first team member."
                            : employeeDirectory
                              ? "No one is listed in the directory yet."
                              : "Complete setup, then add your first employee."}
                    </p>
                    {!employeeDirectory &&
                    roster !== "offboarded" &&
                    roster !== "offboarding" &&
                    (canInvite || canBulkOnboard) ? (
                      <div className="people-empty-actions">
                        {canBulkOnboard ? (
                          <Button
                            type="button"
                            variant="ghost"
                            className="people-toolbar-action-btn is-bulk"
                            onClick={() => setBulkOnboardOpen(true)}
                          >
                            <Upload size={16} strokeWidth={2.2} aria-hidden />
                            <span>Bulk Upload</span>
                          </Button>
                        ) : null}
                        {canInvite && canOpenInvite ? (
                          <Button
                            type="button"
                            className="people-toolbar-action-btn is-invite"
                            onClick={() => {
                              setInviteOpen(true);
                              void refreshPeopleOptions().catch(() => undefined);
                            }}
                          >
                            <UserPlus size={16} strokeWidth={2.2} aria-hidden />
                            <span>Onboard Employee</span>
                          </Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <>
                    {roster === "onboarding" && people?.pendingInvites.length ? (
                      <div className="people-group">
                        <div className="data-table-wrap people-table-frame" data-paginated-table>
                          <table className="data-table employee-directory-table">
                            <thead>
                              <tr>
                                <th className="employee-table-heading-first">Employee</th>
                                <th>Employee ID</th>
                                <th>Department</th>
                                <th>Job title</th>
                                <th />
                              </tr>
                            </thead>
                            <tbody>
                              {people.pendingInvites.map((invite) => {
                                const busy = inviteActionId === invite.id;
                                const name =
                                  [invite.firstName, invite.lastName].filter(Boolean).join(" ") ||
                                  invite.email;
                                return (
                                  <tr key={invite.id}>
                                    <td>
                                      <span className="people-table-name">
                                        <PersonAvatar
                                          firstName={invite.firstName}
                                          lastName={invite.lastName}
                                          email={invite.email}
                                          size="sm"
                                        />
                                        <span className="people-table-person-copy">
                                          <span style={{ fontWeight: 600 }}>{name}</span>
                                          <span className="people-table-email" title={invite.email}>
                                            {invite.email}
                                          </span>
                                        </span>
                                      </span>
                                    </td>
                                    <td
                                      className={
                                        invite.employeeNumber ? undefined : "is-empty-cell"
                                      }
                                    >
                                      {invite.employeeNumber || (
                                        <span className="empty-dash">—</span>
                                      )}
                                    </td>
                                    <td className={invite.department ? undefined : "is-empty-cell"}>
                                      {invite.department || <span className="empty-dash">—</span>}
                                    </td>
                                    <td className={invite.roleName ? undefined : "is-empty-cell"}>
                                      {invite.roleName || <span className="empty-dash">—</span>}
                                    </td>
                                    <td>
                                      <div
                                        className="row-actions"
                                        style={{ display: "inline-flex", gap: "0.5rem" }}
                                      >
                                        {canViewEmployeeDetail ? (
                                          <Link
                                            className="text-btn view-action"
                                            to={orgPath(orgSlug, `people/invite/${invite.id}`)}
                                          >
                                            View
                                          </Link>
                                        ) : null}
                                        {canInvite ? (
                                          <>
                                            <Button
                                              type="button"
                                              variant="ghost"
                                              disabled={busy}
                                              onClick={() =>
                                                void resendPendingInvite(invite.id, invite.email)
                                              }
                                            >
                                              {busy ? "Sending…" : "Resend"}
                                            </Button>
                                            <Button
                                              type="button"
                                              variant="ghost"
                                              disabled={busy}
                                              onClick={() => void cancelPendingInvite(invite.id)}
                                            >
                                              Cancel
                                            </Button>
                                          </>
                                        ) : null}
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : null}

                    {roster !== "onboarding" && membersOnPage ? (
                      <div className="people-group">
                        {selectedMemberIds.size > 0 &&
                        canAssignCenters &&
                        roster === "onboarded" &&
                        !employeeDirectory ? (
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "space-between",
                              padding: "0.625rem 1rem",
                              backgroundColor: "#eff6ff",
                              border: "1px solid #bfdbfe",
                              borderRadius: "0.5rem",
                              marginBottom: "0.75rem",
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: "0.75rem",
                                fontSize: "0.875rem",
                                color: "#1e40af",
                              }}
                            >
                              <span style={{ fontWeight: 600 }}>
                                {selectedMemberIds.size} employee
                                {selectedMemberIds.size === 1 ? "" : "s"} selected
                              </span>
                              <button
                                type="button"
                                onClick={() => setSelectedMemberIds(new Set())}
                                style={{
                                  fontSize: "0.8rem",
                                  color: "#2563eb",
                                  textDecoration: "underline",
                                  background: "none",
                                  border: "none",
                                  cursor: "pointer",
                                  padding: 0,
                                }}
                              >
                                Clear selection
                              </button>
                            </div>
                            <Button
                              type="button"
                              className="btn-sm"
                              onClick={() => setBulkAssignOpen(true)}
                            >
                              Assign Cost / Revenue Center
                            </Button>
                          </div>
                        ) : null}
                        <div className="data-table-wrap people-table-frame" data-paginated-table>
                          <table
                            className={`data-table employee-directory-table${employeeDirectory ? " is-directory-view" : ""}`}
                          >
                            {employeeDirectory ? (
                              <colgroup>
                                <col className="people-directory-employee-col" />
                                <col span={3} />
                              </colgroup>
                            ) : null}
                            <thead>
                              <tr>
                                {canAssignCenters &&
                                roster === "onboarded" &&
                                !employeeDirectory ? (
                                  <th className="people-check-col">
                                    <input
                                      type="checkbox"
                                      checked={isAllSelected}
                                      ref={(el) => {
                                        if (el) el.indeterminate = isSomeSelected;
                                      }}
                                      onChange={toggleSelectAll}
                                      aria-label="Select all employees on this page"
                                    />
                                  </th>
                                ) : null}
                                {sortHeader("name", "Employee")}
                                {sortHeader("employeeNumber", "Employee ID")}
                                <th>Department</th>
                                <th>Job title</th>
                                {roster === "offboarded" ? <th>Last Working Day</th> : null}
                                {canManagePeople && !employeeDirectory ? (
                                  <th className="people-manager-col">Reporting manager</th>
                                ) : null}
                                {showOffboardColumn ? (
                                  <th
                                    scope="col"
                                    className="people-offboard-col"
                                    aria-label="Offboarding"
                                  />
                                ) : null}
                              </tr>
                            </thead>
                            <tbody>
                              {people!.members.map((member) => {
                                const personName =
                                  [member.firstName, member.lastName].filter(Boolean).join(" ") ||
                                  member.email;
                                const canOpenProfile = canViewEmployeeDetail && !employeeDirectory;
                                const membershipId = member.membershipId;
                                const canOffboardEmployee =
                                  membershipId &&
                                  member.isEmployed !== false &&
                                  member.employmentStatus !== "exited" &&
                                  !member.openExitCase;
                                const employeePath = `${orgPath(orgSlug, `people/${member.id}`)}?roster=${roster}`;
                                return (
                                  <tr
                                    key={member.id}
                                    className={
                                      `${member.membershipId === highlightId ? "is-highlighted " : ""}${canOpenProfile ? "is-clickable employee-row-clickable" : ""}`.trim() ||
                                      undefined
                                    }
                                    tabIndex={canOpenProfile ? 0 : undefined}
                                    aria-label={
                                      canOpenProfile
                                        ? `Open ${personName}'s employee profile`
                                        : undefined
                                    }
                                    onClick={
                                      canOpenProfile ? () => navigate(employeePath) : undefined
                                    }
                                    onKeyDown={
                                      canOpenProfile
                                        ? (event) => {
                                            if (
                                              event.target !== event.currentTarget ||
                                              (event.key !== "Enter" && event.key !== " ")
                                            ) {
                                              return;
                                            }
                                            event.preventDefault();
                                            navigate(employeePath);
                                          }
                                        : undefined
                                    }
                                  >
                                    {canAssignCenters &&
                                    roster === "onboarded" &&
                                    !employeeDirectory ? (
                                      <td
                                        className="people-check-col"
                                        onClick={(e) => e.stopPropagation()}
                                      >
                                        {member.membershipId ? (
                                          <input
                                            type="checkbox"
                                            checked={selectedMemberIds.has(member.membershipId)}
                                            onChange={() =>
                                              toggleSelectMember(member.membershipId!)
                                            }
                                            aria-label={`Select ${personName}`}
                                          />
                                        ) : null}
                                      </td>
                                    ) : null}
                                    <td>
                                      <span className="people-table-name">
                                        <PersonAvatar
                                          firstName={member.firstName}
                                          lastName={member.lastName}
                                          email={member.email}
                                          avatarUrl={member.avatarUrl}
                                          size="sm"
                                        />
                                        <span className="people-table-person-copy">
                                          <span style={{ fontWeight: 600 }}>{personName}</span>
                                          {member.email && (
                                            <span
                                              className="people-table-email"
                                              title={member.email}
                                            >
                                              {member.email}
                                            </span>
                                          )}
                                        </span>
                                      </span>
                                    </td>
                                    <td
                                      className={
                                        member.employeeNumber ? undefined : "is-empty-cell"
                                      }
                                    >
                                      {member.employeeNumber || (
                                        <span className="empty-dash">—</span>
                                      )}
                                    </td>
                                    <td className={member.department ? undefined : "is-empty-cell"}>
                                      {member.department || <span className="empty-dash">—</span>}
                                    </td>
                                    <td
                                      className={
                                        member.designation || member.roleName
                                          ? undefined
                                          : "is-empty-cell"
                                      }
                                    >
                                      {member.designation || member.roleName || (
                                        <span className="empty-dash">—</span>
                                      )}
                                    </td>
                                    {roster === "offboarded" ? (
                                      <td>
                                        {member.lastWorkingDay ? (
                                          formatPeopleDate(member.lastWorkingDay)
                                        ) : (
                                          <span className="empty-dash">—</span>
                                        )}
                                      </td>
                                    ) : null}
                                    {canManagePeople && !employeeDirectory ? (
                                      <td
                                        className={`people-manager-cell${
                                          member.reportsTo?.name ? "" : " is-empty-cell"
                                        }`}
                                      >
                                        {member.reportsTo?.name || (
                                          <span className="empty-dash">—</span>
                                        )}
                                      </td>
                                    ) : null}
                                    {showOffboardColumn ? (
                                      <td
                                        className="people-offboard-col"
                                        onClick={(event) => event.stopPropagation()}
                                      >
                                        {canOffboardEmployee ? (
                                          <button
                                            type="button"
                                            className="btn-primary"
                                            aria-label={"Offboard " + personName}
                                            onClick={() =>
                                              setEmployeeToOffboard({
                                                membershipId,
                                                name: personName,
                                              })
                                            }
                                          >
                                            Offboard
                                          </button>
                                        ) : null}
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

                    <TablePagination
                      page={people?.pagination?.page ?? page}
                      pageSize={people?.pagination?.perPage ?? PEOPLE_PAGE_SIZE}
                      totalItems={resultTotal}
                      totalPages={totalPages}
                      onPageChange={setPage}
                      itemLabel="employees"
                    />
                  </>
                )}
              </div>
            )}
          </section>
        </>
      )}

      {showOffboardColumn && employeeToOffboard ? (
        <EmployeeOffboardDialog
          employee={employeeToOffboard}
          canOffboardImmediately={canOffboardImmediately}
          onClose={() => setEmployeeToOffboard(null)}
          onOpenCase={() => {
            const membershipId = employeeToOffboard.membershipId;
            setEmployeeToOffboard(null);
            openExitTab(undefined, true, membershipId);
          }}
          onOffboarded={(caseId, message) => {
            setEmployeeToOffboard(null);
            setDirectoryRetry((current) => current + 1);
            showSuccess(message);
            if (canViewExit || canInvite || permissions.includes("people.edit"))
              openExitTab(caseId);
          }}
        />
      ) : null}

      {inviteOpen && canOpenInvite ? (
        <div className="guide-overlay" role="presentation">
          <div className={`people-invite-shell${inviting ? " is-busy" : ""}`}>
            <form
              className="guide-modal people-invite-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="people-invite-title"
              aria-busy={inviting}
              onSubmit={onSubmit}
            >
              <div className="people-invite-head">
                <div>
                  <h2 id="people-invite-title">Onboard Employee</h2>
                  <p className="people-invite-subtitle">
                    They are added to the roster immediately and can sign in with this email.
                  </p>
                </div>
                <button
                  type="button"
                  className="people-modal-close-btn"
                  aria-label="Close"
                  disabled={inviting}
                  onClick={closeInviteModal}
                >
                  <X size={16} />
                </button>
              </div>

              <div className="people-invite-form-content">
                <div className="people-form-row-2">
                  <div className="people-form-group">
                    <span className="people-field-label">
                      First name <span className="req">*</span>
                    </span>
                    <input
                      id="invite-first-name"
                      type="text"
                      className="people-text-input"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="people-form-group">
                    <span className="people-field-label">Last name</span>
                    <input
                      id="invite-last-name"
                      type="text"
                      className="people-text-input"
                      value={lastName}
                      onChange={(e) => setLastName(e.target.value)}
                    />
                  </div>
                </div>

                <div className="people-form-row-2">
                  <div className="people-form-group">
                    <span className="people-field-label">
                      Employee ID <span className="req">*</span>
                    </span>
                    <input
                      id="invite-employee-id"
                      type="text"
                      className="people-text-input"
                      value={employeeNumber}
                      onChange={(e) => setEmployeeNumber(e.target.value)}
                      placeholder="EMP-0001"
                      required
                    />
                  </div>
                  <div className="people-form-group">
                    <span className="people-field-label">
                      Work email <span className="req">*</span>
                    </span>
                    <input
                      id="invite-work-email"
                      type="email"
                      className="people-text-input"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      required
                    />
                  </div>
                </div>

                <div className="people-form-group">
                  <span className="people-field-label">
                    Business Unit <span className="req">*</span>
                  </span>
                  <div
                    className={
                      businessUnitId === OTHER_BUSINESS_UNIT ? "people-form-row-2" : undefined
                    }
                  >
                    <Select
                      required
                      value={businessUnitId}
                      onChange={(value) => {
                        setBusinessUnitId(value);
                        if (value !== OTHER_BUSINESS_UNIT) {
                          setBusinessUnitCustom("");
                        }
                      }}
                      placeholder="Select business unit"
                      options={[
                        { value: "", label: "Select business unit" },
                        ...(options?.businessUnits ?? []).map((bu) => ({
                          value: bu.id,
                          label: bu.name,
                        })),
                        { value: OTHER_BUSINESS_UNIT, label: "Other" },
                      ]}
                    />

                    {businessUnitId === OTHER_BUSINESS_UNIT ? (
                      <input
                        id="invite-business-unit-custom"
                        type="text"
                        className="people-text-input"
                        placeholder="Enter business unit *"
                        maxLength={191}
                        value={businessUnitCustom}
                        onChange={(e) => setBusinessUnitCustom(e.target.value)}
                        required
                      />
                    ) : null}
                  </div>
                </div>

                <div className="people-form-row-2">
                  <div className="people-form-group">
                    <span className="people-field-label">
                      Department <span className="req">*</span>
                    </span>
                    <Select
                      value={departmentId}
                      onChange={(nextDept) => {
                        setDepartmentId(nextDept);
                        setDesignationId("");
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
                  </div>
                  <div className="people-form-group">
                    <span className="people-field-label">
                      Job title <span className="req">*</span>
                    </span>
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
                    <span className="people-field-subtext">Access comes from this job title.</span>
                  </div>
                </div>

                <div className="people-form-row-2">
                  <div className="people-form-group">
                    <span className="people-field-label">Reporting manager</span>
                    <Select
                      searchable
                      value={reportsToMembershipId}
                      onChange={setReportsToMembershipId}
                      placeholder="No manager"
                      options={[
                        { value: "", label: "No manager" },
                        ...(options?.managers ?? []).map((row) => ({
                          value: row.membershipId,
                          label: row.employeeNumber
                            ? `${row.name} · ${row.employeeNumber}`
                            : row.email
                              ? `${row.name} · ${row.email}`
                              : row.name,
                        })),
                      ]}
                    />
                    <span className="people-field-subtext">
                      Only people whose job title can approve leave or attendance are listed.
                    </span>
                  </div>

                  <div className="people-form-group">
                    <span className="people-field-label">
                      Joining date <span className="req">*</span>
                    </span>
                    <input
                      id="invite-joined-on"
                      type="date"
                      className="people-text-input"
                      value={joinedOn}
                      onChange={(e) => setJoinedOn(e.target.value)}
                      required
                    />
                    <span className="people-field-subtext">
                      Leave renews every year on this date.
                    </span>
                  </div>
                </div>

                <div className="people-form-row-2">
                  <div className="people-form-group">
                    <span className="people-field-label">Employee type</span>
                    <Select
                      value={employmentType}
                      onChange={setEmploymentType}
                      placeholder="Select"
                      options={[
                        {
                          value: "",
                          label: configuredEmployeeTypes.length
                            ? "Select"
                            : "No employee types configured",
                        },
                        ...configuredEmployeeTypes.map((type) => ({
                          value: type.name,
                          label: type.name,
                        })),
                      ]}
                    />
                    <span className="people-field-subtext">
                      {configuredEmployeeTypes.length
                        ? "Comes from Employee types in Entity structure."
                        : "Add employee types in Entity structure, then choose one here."}
                    </span>
                  </div>
                  <div className="people-form-group">
                    <span className="people-field-label">Level</span>
                    <Select
                      value={salaryGradeId}
                      onChange={setSalaryGradeId}
                      placeholder="No level assigned"
                      options={[
                        { value: "", label: "No level assigned" },
                        ...(options?.salaryGrades || []).map((lvl) => ({
                          value: lvl.id,
                          label: lvl.code ? `${lvl.name} (${lvl.code})` : lvl.name,
                        })),
                      ]}
                    />
                  </div>
                </div>
              </div>

              <div className="people-modal-actions">
                <button
                  type="button"
                  className="people-btn-cancel"
                  disabled={inviting}
                  onClick={closeInviteModal}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={inviting}
                  className={`people-btn-submit${inviting ? " is-busy" : ""}`}
                >
                  {inviting ? "Adding employee…" : "Add employee"}
                </button>
              </div>
            </form>
            {inviting ? (
              <div className="people-invite-busy">
                <LoadingMark label="Adding employee" />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      <BulkOnboardModal
        open={bulkOnboardOpen}
        canViewHistory={canViewImportHistory}
        onClose={() => setBulkOnboardOpen(false)}
        onSuccess={() => {
          void load().catch(() => undefined);
        }}
      />

      <OrgBulkCenterAssignModal
        open={bulkAssignOpen}
        selectedMemberIds={Array.from(selectedMemberIds)}
        onClose={() => setBulkAssignOpen(false)}
        onSuccess={() => {
          setSelectedMemberIds(new Set());
          void load().catch(() => undefined);
        }}
      />
    </div>
  );
}
