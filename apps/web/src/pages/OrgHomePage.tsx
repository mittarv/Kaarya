import { CheckCircle2, Loader2, UserPlus, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { api } from "../lib/api";
import {
  logout,
  orgSlugFromUser,
  patchStoredOrg,
  readUser,
  refreshSession,
  workspaceScheme,
} from "../lib/auth";
import { applyColorScheme } from "../lib/colors";
import { submitHandler } from "../lib/catalog";
import { isIndiaCountry } from "../lib/country-options";
import { companyFormFromOrg, companyPayload, type CompanyForm } from "../lib/org";
import { uploadOrgLogo } from "../lib/upload-logo";
import { orgPath } from "../lib/paths";
import { useAppSnackbar } from "../lib/app-snackbar";
import { rewriteNavRoute } from "../lib/org-routes";
import type { PeopleDirectory, PeopleOptions, OrgSetupProgress, Workspace } from "../lib/types";
import Button from "../ui/Button";
import CompanyFields from "../ui/CompanyFields";
import FieldLabel from "../ui/FieldLabel";
import Select from "../ui/Select";
import { PersonAvatar } from "../ui/PersonAvatar";
import SensitiveField, { fieldIsMasked } from "../ui/SensitiveField";
import OrgShell from "../ui/OrgShell";
import OrgAccessPage from "./OrgAccessPage";
import OrgAuditPage from "./OrgAuditPage";
import OrgCompanyPage from "./OrgCompanyPage";
import OrgCompleteProfilePage from "./OrgCompleteProfilePage";
import OrgDepartmentsPage from "./OrgDepartmentsPage";
import OrgEmployeePage from "./OrgEmployeePage";
import OrgJobPositionsPage from "./OrgJobPositionsPage";
import OrgJobRolesPage from "./OrgJobRolesPage";
import OrgMySpacePage from "./OrgMySpacePage";
import OrgOverviewPage from "./OrgOverviewPage";
import OrgProfilePage from "./OrgProfilePage";
import OrgPoliciesPage from "./OrgPoliciesPage";
import OrgSettingsPage from "./OrgSettingsPage";
import LoadingMark from "../ui/LoadingMark";
import { personDisplayName } from "../lib/display-name";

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
  payroll: "payroll.view",
  knowledge: "knowledge.view",
};

const can = (permissions: string[] | undefined, permission: string) =>
  Boolean(permissions?.includes(permission));

export default function OrgHomePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { orgSlug: urlSlug } = useParams<{ orgSlug: string }>();
  const user = readUser();
  const slug = urlSlug || orgSlugFromUser(user);
  const rest = location.pathname.replace(new RegExp(`^/${slug}/?`), "");
  const parts = rest ? rest.split("/").filter(Boolean) : [];
  const section = parts[0] || "home";
  const inviteId = section === "people" && parts[1] === "invite" ? parts[2] : undefined;
  const personId = section === "people" && parts[1] && parts[1] !== "invite" ? parts[1] : undefined;
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(true);
  const { showError } = useAppSnackbar();
  const [accessDirty, setAccessDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | undefined>(undefined);
  const orgId = user?.memberships?.[0]?.organization.id ?? "";
  const showErrorRef = useRef(showError);
  showErrorRef.current = showError;

  const loadWorkspace = async () => {
    const body = await api<{ success: true; data: Workspace }>("/api/org/workspace");
    setWorkspace(body.data);
    return body.data;
  };

  useEffect(() => {
    const current = readUser();
    const scheme = workspaceScheme(current);
    if (scheme) {
      applyColorScheme(scheme);
    }
    const storedOrgId = current?.memberships?.[0]?.organization.id;
    if (storedOrgId) {
      localStorage.setItem("hrms_org", storedOrgId);
    }
    setWorkspaceLoading(true);
    void loadWorkspace()
      .catch((err) =>
        showErrorRef.current(err instanceof Error ? err.message : "Could not load workspace."),
      )
      .finally(() => setWorkspaceLoading(false));
  }, [orgId]);

  const allowNav = useCallback(
    (to: string) => {
      if (section === "access" && accessDirty && to !== location.pathname) {
        setPendingLeave(to);
        return false;
      }
      return true;
    },
    [accessDirty, location.pathname, section],
  );

  const userSlug = orgSlugFromUser(user);
  const navTo = (path: string) => orgPath(slug, path);

  if (userSlug && slug && userSlug !== slug) {
    return <Navigate to={orgPath(userSlug, rest)} replace />;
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
  if (section === "tools") {
    return <Navigate to={navTo("access")} replace />;
  }
  if (section === "company" && !canOpenCompany) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section === "structure" && !canOpenStructure) {
    return <Navigate to={navTo("")} replace />;
  }
  if (section !== "company" && section !== "profile" && needed && !can(permissions, needed)) {
    return <Navigate to={navTo("")} replace />;
  }
  if (workspace.role === "org_admin" && !workspace.organization.onboardingComplete) {
    return <Navigate to={navTo("onboard")} replace />;
  }
  if (workspace.role !== "org_admin" && workspace.profileComplete === false) {
    if (section !== "complete-profile") {
      return <Navigate to={navTo("complete-profile")} replace />;
    }
  }
  if (
    section === "complete-profile" &&
    (workspace.role === "org_admin" || workspace.profileComplete !== false)
  ) {
    return <Navigate to={navTo("")} replace />;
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
  ].filter(
    (item, index, all) =>
      item.id !== "tools_config" &&
      item.id !== "my_profile" &&
      !item.to.endsWith("/tools") &&
      all.findIndex((row) => row.to === item.to) === index,
  );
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

  return (
    <OrgShell
      orgName={org.name || user?.memberships?.[0]?.organization.name || "Organization"}
      logoUrl={org.logoUrl}
      userName={resolvedUserName}
      userRole={workspace.access?.roleDetail.name || workspace.role}
      mySpace={mySpace}
      orgBase={navTo("")}
      profilePath={navTo("profile")}
      onNavigate={allowNav}
    >
      {section === "home" ? <OrgMySpacePage workspace={workspace} /> : null}
      {section === "profile" ? (
        <OrgProfilePage
          roleName={workspace.access?.roleDetail.name || workspace.role}
          onUserNameChange={setDisplayName}
        />
      ) : null}
      {section === "complete-profile" ? <OrgCompleteProfilePage /> : null}
      {section === "overview" ? <OrgOverviewPage workspace={workspace} /> : null}
      {section === "access" ? (
        <OrgAccessPage permissions={permissions} onDirtyChange={setAccessDirty} />
      ) : null}
      {section === "audit" ? <OrgAuditPage permissions={permissions} /> : null}
      {section === "leave" ? <OrgPoliciesPage permissions={permissions} /> : null}
      {section === "attendance" || section === "payroll" || section === "knowledge" ? (
        <Navigate to={navTo("")} replace />
      ) : null}
      {section === "company" ? (
        <>
          {can(permissions, "company.manage") || can(permissions, "company.read") ? (
            <CompanyTab
              workspace={workspace}
              canEdit={can(permissions, "company.manage")}
              onSaved={setWorkspace}
            />
          ) : null}
          <OrgCompanyPage
            permissions={permissions}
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
        </>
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
      {section === "people" && inviteId ? (
        <OrgEmployeePage inviteId={inviteId} permissions={permissions} />
      ) : null}
      {section === "people" && personId ? (
        <OrgEmployeePage personId={personId} permissions={permissions} />
      ) : null}
      {section === "people" && !personId && !inviteId ? (
        <PeopleTab orgSlug={slug} permissions={permissions} />
      ) : null}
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
                  if (to === "/login" || to === "/") {
                    logout();
                    navigate("/", { replace: true });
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

function CompanyTab({
  workspace,
  canEdit,
  onSaved,
}: {
  workspace: Workspace;
  canEdit: boolean;
  onSaved: (workspace: Workspace) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [form, setForm] = useState<CompanyForm>(companyFormFromOrg(workspace.organization));
  const [saved, setSaved] = useState<CompanyForm>(companyFormFromOrg(workspace.organization));
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const editingRef = useRef(editing);
  editingRef.current = editing;

  useEffect(() => {
    if (editingRef.current) {
      return;
    }
    const next = companyFormFromOrg(workspace.organization);
    setForm(next);
    setSaved(next);
  }, [workspace.organization]);

  const dirty =
    JSON.stringify(companyPayload(form)) !== JSON.stringify(companyPayload(saved)) ||
    Boolean(form.logoFile);

  const startEdit = () => {
    if (!canEdit) {
      return;
    }
    setEditing(true);
  };

  const cancelEdit = () => {
    setForm(saved);
    setEditing(false);
  };

  const onSubmit = submitHandler(async () => {
    if (!editing || !canEdit) {
      return;
    }
    if (!form.legalName.trim()) {
      showError("Legal name is required.");
      return;
    }
    if (isIndiaCountry(form.country) && !form.cin.trim()) {
      showError("CIN is required for Indian organizations.");
      return;
    }
    if (!form.logoUrl && !form.logoFile) {
      showError("Organization logo is required.");
      return;
    }
    setSaving(true);
    try {
      let nextForm = form;
      if (form.logoFile) {
        const logoUrl = await uploadOrgLogo(form.logoFile);
        nextForm = { ...form, logoUrl, logoFile: null };
        setForm(nextForm);
        patchStoredOrg({ logoUrl });
      }
      await api("/api/org/profile", {
        method: "PATCH",
        body: JSON.stringify(companyPayload(nextForm)),
      });
      patchStoredOrg({
        onboardingComplete: true,
        cin: nextForm.cin.trim(),
        legalName: nextForm.legalName.trim(),
      });
      await refreshSession();
      const body = await api<{ success: true; data: Workspace }>("/api/org/workspace");
      onSaved(body.data);
      const refreshed = companyFormFromOrg(body.data.organization);
      setForm(refreshed);
      setSaved(refreshed);
      setEditing(false);
      showSuccess("Organization profile saved.");
    } finally {
      setSaving(false);
    }
  }, showError);

  return (
    <form className="card" onSubmit={onSubmit} noValidate>
      <div className="god-section-head company-profile-head">
        <div>
          <h2>Organization profile</h2>
          <p className="hint">
            Workspace-level settings (legal name
            {isIndiaCountry(form.country) ? ", CIN" : ""}, country, currency). Legal entities below
            have their own names and addresses.
          </p>
        </div>
        {canEdit && !editing ? (
          <Button type="button" variant="ghost" onClick={startEdit}>
            Edit
          </Button>
        ) : null}
      </div>
      <CompanyFields
        value={form}
        readOnly={!editing}
        onChange={(next) => {
          setForm(next);
        }}
        onError={showError}
        required={
          isIndiaCountry(form.country) ? ["cin", "legalName", "logo"] : ["legalName", "logo"]
        }
      />
      {editing ? (
        <div className="hero-actions">
          <Button type="button" variant="ghost" onClick={cancelEdit} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || !dirty}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

function StructureTab({ permissions }: { permissions: string[] }) {
  const [pane, setPane] = useState<"departments" | "positions" | "roles">("departments");

  const switchPane = (next: "departments" | "positions" | "roles") => {
    setPane(next);
  };

  return (
    <section className="card">
      <div className="god-section-head">
        <h2>Organization structure</h2>
        <p className="hint">
          {pane === "departments"
            ? "Teams and reporting groups in your organization."
            : pane === "positions"
              ? "Optional job levels or positions within a department (e.g. Senior, Lead)."
              : "Job titles assigned to people — separate from system access under Administration → Access."}
        </p>
      </div>
      <div className="struct-tabs" role="tablist">
        <button
          type="button"
          className={pane === "departments" ? "is-on" : ""}
          onClick={() => switchPane("departments")}
        >
          Departments
        </button>
        <button
          type="button"
          className={pane === "positions" ? "is-on" : ""}
          onClick={() => switchPane("positions")}
        >
          Job positions
        </button>
        <button
          type="button"
          className={pane === "roles" ? "is-on" : ""}
          onClick={() => switchPane("roles")}
        >
          Job roles
        </button>
      </div>

      {pane === "departments" ? (
        <OrgDepartmentsPage permissions={permissions} onChanged={() => {}} />
      ) : null}
      {pane === "positions" ? (
        <OrgJobPositionsPage
          permissions={permissions}
          onConfigureDepartments={() => switchPane("departments")}
        />
      ) : null}
      {pane === "roles" ? (
        <OrgJobRolesPage
          permissions={permissions}
          onConfigureDepartments={() => switchPane("departments")}
          onConfigurePositions={() => switchPane("positions")}
        />
      ) : null}
    </section>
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

function PeopleTab({ orgSlug, permissions }: { orgSlug: string; permissions: string[] }) {
  const { showError, showSuccess } = useAppSnackbar();
  const canInvite = permissions.includes("people.invite");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [inviteSuccess, setInviteSuccess] = useState<{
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
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [people, setPeople] = useState<PeopleDirectory | null>(null);
  const [loading, setLoading] = useState(true);
  const [inviteReady, setInviteReady] = useState<boolean | null>(null);
  const [search, setSearch] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [jobPositionFilter, setJobPositionFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [employmentTypeFilter, setEmploymentTypeFilter] = useState("");
  const [page, setPage] = useState(1);
  const [roster, setRoster] = useState<"active" | "deactivated">("active");
  const [directoryScope, setDirectoryScope] = useState<string | null>(null);

  const closeInviteModal = () => {
    if (inviting) {
      return;
    }
    setInviteOpen(false);
    setInviteSuccess(null);
  };

  const load = async () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("search", search.trim());
    if (departmentFilter) params.set("departmentId", departmentFilter);
    if (jobPositionFilter) params.set("jobPositionId", jobPositionFilter);
    if (statusFilter) params.set("employmentStatus", statusFilter);
    if (employmentTypeFilter) params.set("employmentType", employmentTypeFilter);
    params.set("roster", roster);
    params.set("page", String(page));
    params.set("perPage", "20");
    const query = params.toString();

    const requests: [
      Promise<{ success: true; data: PeopleDirectory }>,
      Promise<{ success: true; data: PeopleOptions }>,
      Promise<{ success: true; data: OrgSetupProgress }> | null,
    ] = [
      api<{ success: true; data: PeopleDirectory }>(
        `/api/org/employees${query ? `?${query}` : ""}`,
      ),
      api<{ success: true; data: PeopleOptions }>("/api/org/employees/options"),
      canInvite ? api<{ success: true; data: OrgSetupProgress }>("/api/org/setup-progress") : null,
    ];
    const [peopleBody, optionsBody, setupBody] = await Promise.all([
      requests[0],
      requests[1],
      requests[2] ?? Promise.resolve(null),
    ]);
    setPeople(peopleBody.data);
    setDirectoryScope(peopleBody.data.directoryScope ?? null);
    setOptions(optionsBody.data);
    if (setupBody) {
      const priorStepsDone = setupBody.data.steps
        .filter((step) => step.id !== "non_admin_member")
        .every((step) => step.complete);
      setInviteReady(priorStepsDone);
    } else {
      setInviteReady(null);
    }
    if (!departmentId && optionsBody.data.departments[0]) {
      setDepartmentId(optionsBody.data.departments[0].id);
    }
    const rolesInDept = optionsBody.data.designations.filter(
      (row) => row.departmentId === (departmentId || optionsBody.data.departments[0]?.id),
    );
    if (!designationId && rolesInDept[0]) {
      setDesignationId(rolesInDept[0].id);
    }
  };

  useEffect(() => {
    setLoading(true);
    void load()
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load people."))
      .finally(() => setLoading(false));
  }, [
    showError,
    search,
    departmentFilter,
    jobPositionFilter,
    statusFilter,
    employmentTypeFilter,
    page,
    roster,
  ]);

  useEffect(() => {
    if (!inviteSuccess) {
      return;
    }
    const timer = window.setTimeout(() => {
      setInviteOpen(false);
      setInviteSuccess(null);
    }, 2800);
    return () => window.clearTimeout(timer);
  }, [inviteSuccess]);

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
      const body = await api<{ success: true; message: string; data: { id: string } }>(
        "/api/org/employees/invite",
        {
          method: "POST",
          body: JSON.stringify({
            email,
            firstName,
            lastName,
            employeeNumber,
            departmentId,
            designationId,
          }),
        },
      );
      const nextInvite = {
        id: body.data.id,
        email: email.trim(),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        roleSlug: "member",
        roleName: jobRole?.name || "Member",
        employeeNumber: employeeNumber.trim(),
        department: department?.name ?? null,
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
      setInviteSuccess({
        id: nextInvite.id,
        email: nextInvite.email,
        firstName: nextInvite.firstName || "",
        lastName: nextInvite.lastName || "",
        employeeNumber: nextInvite.employeeNumber || "",
        department: nextInvite.department,
        roleName: nextInvite.roleName,
      });
      setHighlightInviteId(nextInvite.id);
      showSuccess(body.message);
      setEmail("");
      setFirstName("");
      setLastName("");
      setEmployeeNumber("");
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
  const memberCount = people?.pagination?.total ?? people?.members.length ?? 0;
  const activeTotal = people?.activeTotal ?? memberCount;
  const deactivatedTotal = people?.deactivatedTotal ?? 0;
  const pendingCount = roster === "active" ? (people?.pendingInvites.length ?? 0) : 0;
  const totalPages = people?.pagination?.totalPages ?? 1;
  const canRevealPhone = Boolean(
    people?.canRevealSensitive ?? permissions.includes("people.reveal_sensitive"),
  );

  return (
    <div className="org-stack people-page">
      <header className="people-page-head">
        <div>
          <p className="eyebrow">Directory</p>
          <h1>People</h1>
          <p className="lede">
            {roster === "active"
              ? `${activeTotal} active employee${activeTotal === 1 ? "" : "s"}`
              : `${deactivatedTotal} deactivated employee${deactivatedTotal === 1 ? "" : "s"}`}
            {roster === "active" && deactivatedTotal ? ` · ${deactivatedTotal} deactivated` : ""}
            {pendingCount
              ? ` · ${pendingCount} pending invite${pendingCount === 1 ? "" : "s"}`
              : ""}
          </p>
        </div>
        {canInvite && roster === "active" ? (
          <Button type="button" onClick={() => setInviteOpen(true)} disabled={!canOpenInvite}>
            <UserPlus size={16} strokeWidth={2.2} aria-hidden />
            Invite employee
          </Button>
        ) : null}
      </header>

      <div className="struct-pane-intro">
        <p>
          Each person belongs to a <strong>department</strong> and a <strong>job role</strong> under
          a job position. What they can open in HRMS comes from that role&apos;s access settings.
        </p>
      </div>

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

      {canInvite && inviteReady === false ? (
        <div className="struct-empty-panel">
          <h3>Finish Getting Started first</h3>
          <p>
            Complete steps 1–3 on Admin Overview (legal entity, departments and job roles, and
            access review) before inviting anyone.
          </p>
          <Link to={orgPath(orgSlug, "overview")}>
            <Button type="button">Go to Admin Overview</Button>
          </Link>
        </div>
      ) : null}

      {canInvite && !hasDepartments && options ? (
        <div className="struct-empty-panel">
          <h3>Create a department first</h3>
          <p>People invites need a department. Add at least one under Structure → Departments.</p>
          <Link to={orgPath(orgSlug, "structure")}>
            <Button type="button">Go to Structure</Button>
          </Link>
        </div>
      ) : null}

      {canInvite && hasDepartments && !hasJobRoles && options ? (
        <div className="struct-empty-panel">
          <h3>Create a job role first</h3>
          <p>
            Invites need a job role to assign. Add a job position under Structure, then create a job
            role under Job roles.
          </p>
          <Link to={orgPath(orgSlug, "job-roles")}>
            <Button type="button">Go to Job roles</Button>
          </Link>
        </div>
      ) : null}

      <section className="card people-directory">
        <div className="people-roster-tabs" role="tablist" aria-label="Employee roster">
          <button
            type="button"
            role="tab"
            aria-selected={roster === "active"}
            className={`policy-tab${roster === "active" ? " is-active" : ""}`}
            onClick={() => {
              setPage(1);
              setRoster("active");
              setStatusFilter("");
            }}
          >
            Active{activeTotal ? ` (${activeTotal})` : ""}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={roster === "deactivated"}
            className={`policy-tab${roster === "deactivated" ? " is-active" : ""}`}
            onClick={() => {
              setPage(1);
              setRoster("deactivated");
              setStatusFilter("");
            }}
          >
            Deactivated{deactivatedTotal ? ` (${deactivatedTotal})` : ""}
          </button>
        </div>
        <div className="people-directory-toolbar">
          <input
            type="search"
            placeholder="Search by name, email, or employee ID"
            value={search}
            onChange={(event) => {
              setPage(1);
              setSearch(event.target.value);
            }}
          />
          <Select
            value={departmentFilter}
            onChange={(next) => {
              setPage(1);
              setDepartmentFilter(next);
            }}
            placeholder="All departments"
            options={[
              { value: "", label: "All departments" },
              ...(options?.departments.map((row) => ({ value: row.id, label: row.name })) ?? []),
            ]}
          />
          <Select
            value={jobPositionFilter}
            onChange={(next) => {
              setPage(1);
              setJobPositionFilter(next);
            }}
            placeholder="All positions"
            options={[
              { value: "", label: "All positions" },
              ...(options?.jobPositions.map((row) => ({ value: row.id, label: row.name })) ?? []),
            ]}
          />
          {roster === "active" ? (
            <Select
              value={statusFilter}
              onChange={(next) => {
                setPage(1);
                setStatusFilter(next);
              }}
              placeholder="All statuses"
              options={[
                { value: "", label: "All statuses" },
                { value: "active", label: "Active" },
                { value: "on_leave", label: "On leave" },
              ]}
            />
          ) : null}
          <Select
            value={employmentTypeFilter}
            onChange={(next) => {
              setPage(1);
              setEmploymentTypeFilter(next);
            }}
            placeholder="All employment types"
            options={[
              { value: "", label: "All employment types" },
              { value: "full_time", label: "Full time" },
              { value: "part_time", label: "Part time" },
              { value: "intern", label: "Intern" },
              { value: "contract", label: "Contract" },
            ]}
          />
        </div>
        {loading ? (
          <LoadingMark label="Loading people" />
        ) : !memberCount && !pendingCount ? (
          <div className="struct-empty-panel">
            <h3>{roster === "deactivated" ? "No deactivated employees" : "No employees yet"}</h3>
            <p>
              {roster === "deactivated"
                ? "Offboarded employees appear here and are excluded from active headcount."
                : canInvite && canOpenInvite
                  ? "Use Invite employee to add your first team member."
                  : "Complete setup steps, then invite your first employee."}
            </p>
            {roster === "active" && canInvite && canOpenInvite ? (
              <Button type="button" onClick={() => setInviteOpen(true)}>
                <UserPlus size={16} strokeWidth={2.2} aria-hidden />
                Invite employee
              </Button>
            ) : null}
          </div>
        ) : (
          <>
            {memberCount ? (
              <div className="people-group">
                <div className="people-group-head">
                  <h2>Employees</h2>
                  <span className="people-group-count">{memberCount}</span>
                </div>
                <div className="data-table-wrap">
                  <table className="data-table people-directory-table">
                    <thead>
                      <tr>
                        <th>Employee</th>
                        <th>ID</th>
                        <th>Email</th>
                        <th>Phone</th>
                        <th>Department</th>
                        <th>Position</th>
                        <th>Manager</th>
                        <th>Status</th>
                        <th />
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
                              {[member.firstName, member.lastName].filter(Boolean).join(" ") ||
                                member.email}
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
                                onRevealed={(next) => {
                                  setPeople((current) => {
                                    if (!current) return current;
                                    return {
                                      ...current,
                                      members: current.members.map((row) =>
                                        row.id === member.id
                                          ? {
                                              ...row,
                                              phone: next,
                                              maskedFields: (row.maskedFields || []).filter(
                                                (key) => key !== "phone",
                                              ),
                                            }
                                          : row,
                                      ),
                                    };
                                  });
                                }}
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
                              member.jobPosition || member.roleName ? undefined : "is-empty-cell"
                            }
                          >
                            {member.jobPosition || member.roleName || "—"}
                          </td>
                          <td className={member.reportsTo?.name ? undefined : "is-empty-cell"}>
                            {member.reportsTo?.name || "—"}
                          </td>
                          <td>
                            {member.employmentStatus === "exited" ? (
                              <span className="status-pill is-attention">Deactivated</span>
                            ) : (
                              member.employmentStatus.replace(/_/g, " ")
                            )}
                          </td>
                          <td>
                            <Link className="text-btn" to={orgPath(orgSlug, `people/${member.id}`)}>
                              View
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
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
                    <span>
                      Page {page} of {totalPages}
                    </span>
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
              </div>
            ) : null}

            {pendingCount ? (
              <div className="people-group">
                <div className="people-group-head">
                  <h2>Pending invites</h2>
                  <span className="people-group-count">{pendingCount}</span>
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
          </>
        )}
      </section>

      {inviteOpen && canOpenInvite ? (
        <div
          className="guide-overlay"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget && !inviting) {
              closeInviteModal();
            }
          }}
        >
          {inviteSuccess ? (
            <div
              className="guide-modal people-invite-modal"
              role="dialog"
              aria-modal="true"
              aria-labelledby="people-invite-success-title"
              onClick={(event) => event.stopPropagation()}
            >
              <div className="people-invite-success">
                <CheckCircle2
                  size={44}
                  strokeWidth={2}
                  aria-hidden
                  className="people-invite-success-icon"
                />
                <h2 id="people-invite-success-title">Invite sent</h2>
                <p className="people-invite-success-name">
                  {[inviteSuccess.firstName, inviteSuccess.lastName].filter(Boolean).join(" ")}
                </p>
                <p className="hint">
                  An email was sent to <strong>{inviteSuccess.email}</strong>. They&apos;ll complete
                  personal details after joining. Access comes from{" "}
                  <strong>{inviteSuccess.roleName}</strong>
                  {inviteSuccess.department ? (
                    <>
                      {" "}
                      in <strong>{inviteSuccess.department}</strong>
                    </>
                  ) : null}
                  .
                </p>
                <div className="row-actions people-invite-success-actions">
                  <Button type="button" onClick={closeInviteModal}>
                    Done
                  </Button>
                </div>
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
              onClick={(event) => event.stopPropagation()}
            >
              {inviting ? (
                <div className="people-invite-busy" aria-hidden>
                  <LoadingMark label="Sending invite" />
                </div>
              ) : null}
              <div className="guide-modal-head">
                <div>
                  <h2 id="people-invite-title">Invite employee</h2>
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
                    <FieldLabel required>Job role</FieldLabel>
                    <span className="field-help">Access comes from this role.</span>
                    <Select
                      value={designationId}
                      onChange={setDesignationId}
                      required
                      placeholder="Select job role"
                      options={[
                        { value: "", label: "Select job role" },
                        ...rolesForDepartment.map((row) => ({
                          value: row.id,
                          label: row.jobPosition?.name
                            ? `${row.name} · ${row.jobPosition.name}`
                            : row.name,
                        })),
                      ]}
                    />
                  </label>
                </div>
              </fieldset>
              <div className="row-actions">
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
                      <Loader2 size={16} strokeWidth={2.2} className="icon-spin" aria-hidden />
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
