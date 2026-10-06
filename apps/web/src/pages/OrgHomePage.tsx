import { ArrowUpDown, CheckCircle2, Filter, Search, UserMinus, UserPlus, X } from "lucide-react";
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
import { ORG_DATA_EVENT } from "../lib/org-events";
import { orgPath } from "../lib/paths";
import { useAppSnackbar } from "../lib/app-snackbar";
import { membershipBySlug, SELECT_ENTITY_PATH, writeStoredOrganizationId } from "../lib/org-routes";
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
import OrgMyLeavePage from "./OrgMyLeavePage";
import OrgSettingsPage from "./OrgSettingsPage";
import OrgKnowledgePage from "./OrgKnowledgePage";
import OrgNotificationsPage from "./OrgNotificationsPage";
import LoadingMark from "../ui/LoadingMark";
import TypingLoader from "../ui/TypingLoader";
import { personDisplayName } from "../lib/display-name";
import NotFoundPage from "./NotFoundPage";

// const OrgCompliancePage = lazy(() => import("./OrgCompliancePage"));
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
  "notifications",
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
  // Departments, job titles, levels, types, and centers are managed in the organization superadmin.
  if (section === "structure") {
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
  // Compliance module is disabled. Direct /compliance links leave the section.
  if (section === "compliance") {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "announcements" && !canOpenAnnouncements) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "reimbursement" && !canOpenReimbursement) {
    return <Navigate to={navTo("")} replace />;
  }
  const canOpenApprovals =
    can(permissions, "leave.approve") || can(permissions, "attendance.approve");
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
  const timePane = new URLSearchParams(location.search).get("pane");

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
      reimbursementCategoriesCount={workspace.stats.reimbursementCategories ?? 0}
      orgBase={navTo("")}
      profilePath={navTo("profile")}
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
          timePane === "holidays" ? (
            <OrgPoliciesPage permissions={permissions} employeeHolidaysOnly />
          ) : timePane === "requests" || timePane === "balance" ? (
            <OrgMyLeavePage
              permissions={permissions}
              isEmployed
              focus={timePane}
              onOpenAttendance={() => navigate(navTo("time-leave"))}
            />
          ) : (
            <OrgMyAttendancePage permissions={permissions} isEmployed initialPane="attendance" />
          )
        ) : (
          <Navigate to={navTo("")} replace />
        )
      ) : null}
      {section === "approvals" ? (
        <OrgLeaveOpsPage
          permissions={permissions}
          mode="approvals"
          isEmployed={workspace.isEmployed !== false}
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
      {/* Compliance module disabled
      {section === "compliance" ? (
        <Suspense fallback={<TypingLoader label="Loading compliance…" />}>
          <OrgCompliancePage permissions={permissions} />
        </Suspense>
      ) : null}
      */}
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
        <PeopleTab orgSlug={slug} permissions={permissions} />
      ) : null}
      {section === "people" && (personId || inviteId) ? (
        can(permissions, "people.read") || inviteId ? (
          <OrgEmployeePage
            personId={personId}
            inviteId={inviteId}
            permissions={permissions}
            onClose={() => navigate(navTo("people"))}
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
  const canTeamLeave =
    effectivePermissions.includes("leave.view") || effectivePermissions.includes("leave.approve");
  const canTeamAttendance =
    effectivePermissions.includes("attendance.view") ||
    effectivePermissions.includes("attendance.approve") ||
    effectivePermissions.includes("attendance.correct");
  const canAdjust = effectivePermissions.includes("leave.adjust");
  const canConfigure =
    effectivePermissions.includes("leave.edit") ||
    effectivePermissions.includes("policies.configure") ||
    effectivePermissions.includes("attendance.configure");
  const canPersonal =
    isEmployed &&
    (permissions.includes("leave.create") ||
      permissions.includes("leave.view") ||
      permissions.includes("attendance.view") ||
      permissions.includes("attendance.create"));

  type OpsTab = "leave-tracker" | "attendance-tracker" | "adjust" | "configuration";
  const tabs: Array<{ id: OpsTab; label: string; show: boolean }> = [
    { id: "leave-tracker", label: "Leave Tracker", show: canTeamLeave },
    { id: "attendance-tracker", label: "Attendance Tracker", show: canTeamAttendance },
    { id: "adjust", label: "Adjust Leave Balance", show: canAdjust },
    { id: "configuration", label: "Configuration", show: canConfigure },
  ];
  const visible = tabs.filter((item) => item.show);
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const tab: OpsTab =
    visible.find((item) => item.id === requestedTab)?.id ?? visible[0]?.id ?? "leave-tracker";
  const setTab = (next: OpsTab) =>
    setSearchParams(
      (current) => {
        const params = new URLSearchParams(current);
        params.set("tab", next);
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
      <header className="la-page-head">
        <div>
          <h1>Leave & Attendance</h1>
          <p className="lede">
            Track leave and attendance, adjust balances, and configure leave types and shifts.
          </p>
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
      {tab === "leave-tracker" && canTeamLeave ? (
        <OrgLeaveAttendanceOverviewPage permissions={effectivePermissions} variant="tracker" />
      ) : null}
      {tab === "attendance-tracker" && canTeamAttendance ? (
        <OrgAttendancePage
          permissions={effectivePermissions}
          isEmployed={isEmployed}
          initialTab="team"
          opsOnly
        />
      ) : null}
      {tab === "adjust" && canAdjust ? (
        <OrgLeaveOpsPage permissions={effectivePermissions} mode="adjust" isEmployed={isEmployed} />
      ) : null}
      {tab === "configuration" && canConfigure ? (
        <OrgPoliciesPage permissions={effectivePermissions} view="configuration" embedded />
      ) : null}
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
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [employeeNumber, setEmployeeNumber] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [designationId, setDesignationId] = useState("");
  const [employmentType, setEmploymentType] = useState("");
  const [salaryGradeId, setSalaryGradeId] = useState("");
  const [shiftTypeId, setShiftTypeId] = useState("");
  const [reportsToMembershipId, setReportsToMembershipId] = useState("");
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
  const canOpenExit = canViewExit || canCreateOffboard;
  const [moduleTab, setModuleTab] = useState<PeopleModuleTab>(() => {
    if (!canOpenExit) return "employees";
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
  const optionsLoaded = useRef(false);

  const formatPeopleDate = (value: string | Date | null | undefined) => {
    if (!value) return "—";
    const date = typeof value === "string" ? new Date(value) : value;
    return Number.isNaN(date.getTime())
      ? String(value)
      : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  };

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
    if (!canOpenExit) return;
    if (searchParams.get("tab") !== "exit" && searchParams.get("action") !== "offboard") return;
    setModuleTab("exit");
    setExitCaseId(searchParams.get("caseId") ?? "");
    setOffboardAction(searchParams.get("action") === "offboard");
    setOffboardMembershipId(searchParams.get("membershipId") ?? "");
  }, [searchParams, canOpenExit]);

  useEffect(() => {
    const urlWantsExit =
      searchParams.get("tab") === "exit" || searchParams.get("action") === "offboard";
    if (urlWantsExit && moduleTab !== "exit") return;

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
        Promise<{ success: true; data: PeopleOptions } | null>,
        Promise<{ success: true; data: OrgSetupProgress }> | null,
      ] = [
        api<{ success: true; data: PeopleDirectory }>(
          `/api/org/employees${query ? `?${query}` : ""}`,
          { signal },
        ),
        optionsLoaded.current
          ? Promise.resolve(null)
          : api<{ success: true; data: PeopleOptions }>("/api/org/employees/options", { signal }),
        canInvite && !optionsLoaded.current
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
      setProfileCompletionById(
        Object.fromEntries([
          ...peopleBody.data.members.map((member) => [member.id, member.profileCompletion ?? 0]),
          ...peopleBody.data.pendingInvites.map((invite) => [
            invite.id,
            invite.profileCompletion ?? 0,
          ]),
        ]),
      );
      if (optionsBody) {
        optionsLoaded.current = true;
        setOptions(optionsBody.data);
        if (setupBody) setInviteReady(true);
        if (!departmentId && optionsBody.data.departments[0]) {
          setDepartmentId(optionsBody.data.departments[0].id);
        }
        if (optionsBody.data.employeeTypes?.length) {
          const def = optionsBody.data.employeeTypes.find((t) => t.isDefault);
          if (def) {
            setEmploymentType((curr) => {
              const lower = curr?.trim().toLowerCase();
              return !curr || lower === "user" || lower === "employee" ? def.name : curr;
            });
          }
        }
        if (optionsBody.data.shiftTypes?.length) {
          setShiftTypeId((curr) => curr || optionsBody.data.shiftTypes![0]?.id || "");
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
          lastName: lastName.trim(),
          employeeNumber,
          departmentId,
          designationId,
          employmentType:
            employmentType && !["user", "employee"].includes(employmentType.trim().toLowerCase())
              ? employmentType
              : options?.employeeTypes?.find(
                  (t) => !["user", "employee"].includes(t.name.trim().toLowerCase()),
                )?.name || "Full-time",
          salaryGradeId: salaryGradeId || null,
          shiftTypeId: shiftTypeId || null,
          reportsToMembershipId: reportsToMembershipId || null,
        }),
      });
      const successRow = {
        mode: "employed" as const,
        id: body.data.membershipId || body.data.id || email.trim(),
        email: email.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        employeeNumber: employeeNumber.trim(),
        department: department?.name ?? null,
        roleName: jobRole?.name || "Member",
      };
      setRoster("onboarded");
      setPage(1);
      setInviteSuccess(successRow);
      setEmail("");
      setFirstName("");
      setLastName("");
      setEmployeeNumber("");
      setSalaryGradeId("");
      setShiftTypeId("");
      setReportsToMembershipId("");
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
  const onboardingTotal = people?.onboardingTotal ?? people?.pendingInvites?.length ?? 0;
  const resultTotal = people?.pagination?.total ?? 0;
  const totalPages = people?.pagination?.totalPages ?? 1;
  const isEmpty = roster === "onboarding" ? resultTotal === 0 : membersOnPage === 0;
  const showSetupLoading = canInvite && !optionsReady;

  const openExitTab = (caseId?: string, initiateOffboard = false) => {
    if (!canOpenExit) return;
    setModuleTab("exit");
    setExitCaseId(caseId ?? "");
    setOffboardAction(initiateOffboard);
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
      <header className="people-page-head">
        <div>
          <h1>Employee Management</h1>
          {showSetupLoading ? (
            <p className="lede">Loading entity structure…</p>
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

      {showSetupLoading ? (
        <LoadingMark label="Loading People" />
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
          {canInvite || canOpenExit ? (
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
              {canInvite ? (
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
                  Exit &amp; Offboarding
                </button>
              ) : null}
            </div>
          ) : null}

          <section
            className={`card people-module-panel${loading ? " is-refreshing" : ""}`}
            aria-busy={loading}
          >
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
                {roster !== "onboarding" || onboardingTotal > 0 || Boolean(search) ? (
                  <div
                    className={`people-directory-toolbar${filtersOpen ? " is-filters-open" : ""}`}
                  >
                    <label className="people-search-pill">
                      <Search size={16} strokeWidth={2} aria-hidden />
                      <input
                        type="text"
                        role="searchbox"
                        autoComplete="off"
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
                          : canInvite && canOpenInvite
                            ? "Use Onboard Employee to add your first team member."
                            : "Complete setup, then add your first employee."}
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
                    {roster === "onboarding" && people?.pendingInvites.length ? (
                      <div className="people-group">
                        <div className="data-table-wrap">
                          <table className="data-table employee-directory-table">
                            <thead>
                              <tr>
                                <th className="employee-table-heading-first">Employee</th>
                                <th>Employee ID</th>
                                <th>Department</th>
                                <th>Job title</th>
                                <th>Profile Completion</th>
                                <th>Actions</th>
                              </tr>
                            </thead>
                            <tbody>
                              {people.pendingInvites.map((invite) => {
                                const busy = inviteActionId === invite.id;
                                const name =
                                  [invite.firstName, invite.lastName].filter(Boolean).join(" ") ||
                                  invite.email;
                                const completion =
                                  profileCompletionById[invite.id] ?? invite.profileCompletion ?? 0;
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
                                        <div
                                          style={{
                                            display: "flex",
                                            flexDirection: "column",
                                            gap: "0.15rem",
                                          }}
                                        >
                                          {canViewEmployeeDetail ? (
                                            <Link
                                              className="text-btn"
                                              to={orgPath(orgSlug, `people/invite/${invite.id}`)}
                                              style={{ fontWeight: 600, textAlign: "left" }}
                                            >
                                              {name}
                                            </Link>
                                          ) : (
                                            <span style={{ fontWeight: 600 }}>{name}</span>
                                          )}
                                          <span
                                            style={{ fontSize: "0.75rem", color: "var(--muted)" }}
                                          >
                                            {invite.email}
                                          </span>
                                        </div>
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
                                      <div className="people-profile-completion">
                                        <span>{completion}%</span>
                                        <span className="people-profile-progress" aria-hidden>
                                          <span style={{ width: `${completion}%` }} />
                                        </span>
                                      </div>
                                    </td>
                                    <td>
                                      <div
                                        className="row-actions"
                                        style={{ display: "inline-flex", gap: "0.5rem" }}
                                      >
                                        {canViewEmployeeDetail ? (
                                          <Link
                                            className="text-btn"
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
                        <div className="data-table-wrap">
                          <table className="data-table employee-directory-table">
                            <thead>
                              <tr>
                                {sortHeader("name", "Employee")}
                                {sortHeader("employeeNumber", "Employee ID")}
                                {sortHeader("department", "Department")}
                                {sortHeader("designation", "Job title")}
                                <th>
                                  {roster === "offboarded"
                                    ? "Last Working Day"
                                    : "Profile Completion"}
                                </th>
                                <th>{canViewEmployeeDetail ? "Actions" : "Manager"}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {people!.members.map((member) => {
                                const completion =
                                  profileCompletionById[member.id] ?? member.profileCompletion ?? 0;
                                return (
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
                                        <div
                                          style={{
                                            display: "flex",
                                            flexDirection: "column",
                                            gap: "0.15rem",
                                          }}
                                        >
                                          {canManagePeople && canViewEmployeeDetail ? (
                                            <Link
                                              className="text-btn"
                                              to={`${orgPath(orgSlug, `people/${member.id}`)}?roster=${roster}`}
                                              style={{ fontWeight: 600, textAlign: "left" }}
                                            >
                                              {[member.firstName, member.lastName]
                                                .filter(Boolean)
                                                .join(" ") || member.email}
                                            </Link>
                                          ) : (
                                            <span style={{ fontWeight: 600 }}>
                                              {[member.firstName, member.lastName]
                                                .filter(Boolean)
                                                .join(" ") || member.email}
                                            </span>
                                          )}
                                          {member.email && (
                                            <span
                                              style={{ fontSize: "0.75rem", color: "var(--muted)" }}
                                            >
                                              {member.email}
                                            </span>
                                          )}
                                        </div>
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
                                    <td>
                                      {roster === "offboarded" ? (
                                        member.lastWorkingDay ? (
                                          formatPeopleDate(member.lastWorkingDay)
                                        ) : (
                                          <span className="empty-dash">—</span>
                                        )
                                      ) : (
                                        <div className="people-profile-completion">
                                          <span>{completion}%</span>
                                          <span className="people-profile-progress" aria-hidden>
                                            <span style={{ width: `${completion}%` }} />
                                          </span>
                                        </div>
                                      )}
                                    </td>
                                    <td>
                                      {canManagePeople && canViewEmployeeDetail ? (
                                        <Link
                                          className="text-btn"
                                          to={`${orgPath(orgSlug, `people/${member.id}`)}?roster=${roster}`}
                                        >
                                          View
                                        </Link>
                                      ) : (
                                        member.reportsTo?.name || (
                                          <span className="empty-dash">—</span>
                                        )
                                      )}
                                    </td>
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
        </>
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
                  An onboarding invitation has been sent to <strong>{inviteSuccess.email}</strong>.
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
              className={`guide-modal people-invite-modal${inviting ? " is-busy" : ""}`}
              role="dialog"
              aria-modal="true"
              aria-labelledby="people-invite-title"
              aria-busy={inviting}
              onSubmit={onSubmit}
            >
              {inviting ? (
                <div className="people-invite-busy" aria-hidden>
                  <LoadingMark label="Adding employee" />
                </div>
              ) : null}
              <div className="guide-modal-head">
                <div>
                  <h2 id="people-invite-title">Onboard Employee</h2>
                  <p className="hint">
                    They are added to the roster immediately and can sign in with this email.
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
                <h3 className="people-invite-section-title">Basic Information</h3>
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
                    <FieldLabel>Last name</FieldLabel>
                    <input value={lastName} onChange={(e) => setLastName(e.target.value)} />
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
                <h3 className="people-invite-section-title">Job Details</h3>
                <div className="grid-2">
                  <label>
                    <FieldLabel required>Department</FieldLabel>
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
                <label>
                  <FieldLabel>Reporting manager</FieldLabel>
                  <Select
                    searchable
                    value={reportsToMembershipId}
                    onChange={setReportsToMembershipId}
                    placeholder="Select reporting manager"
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
                </label>
                <div className="grid-2">
                  <label>
                    <FieldLabel>Level / Grade</FieldLabel>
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
                <h3 className="people-invite-section-title">Employment</h3>
                <div className="grid-2">
                  <label>
                    <FieldLabel>Employee type</FieldLabel>
                    <Select
                      value={employmentType}
                      onChange={setEmploymentType}
                      options={[
                        ...(options?.employeeTypes
                          ?.filter((t) => {
                            const lower = t.name.trim().toLowerCase();
                            return lower !== "user" && lower !== "employee";
                          })
                          .map((t) => ({
                            value: t.name,
                            label: t.name,
                          })) ?? [
                          { value: "Full-time", label: "Full time" },
                          { value: "Part-time", label: "Part time" },
                          { value: "Intern", label: "Intern" },
                          { value: "Contract", label: "Contract" },
                        ]),
                      ]}
                    />
                  </label>
                </div>
                <label>
                  <FieldLabel>Shift</FieldLabel>
                  <span className="field-help">Work schedule and attendance tracking shift.</span>
                  <Select
                    value={shiftTypeId}
                    onChange={setShiftTypeId}
                    placeholder="Select shift (optional)"
                    options={[
                      { value: "", label: "Standard / Default shift" },
                      ...(options?.shiftTypes || []).map((s) => ({
                        value: s.id,
                        label: `${s.name} (${s.startTime} - ${s.endTime})`,
                      })),
                    ]}
                  />
                </label>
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
                      Adding employee…
                    </>
                  ) : (
                    "Add employee"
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
