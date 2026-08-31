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
import { orgPath } from "../lib/paths";
import { rewriteNavRoute } from "../lib/org-routes";
import type { PeopleDirectory, PeopleOptions, SalaryGrade, Workspace } from "../lib/types";
import Button from "../ui/Button";
import CompanyFields from "../ui/CompanyFields";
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
import OrgPlaceholderPage from "./OrgPlaceholderPage";
import OrgProfilePage from "./OrgProfilePage";
import OrgSettingsPage from "./OrgSettingsPage";
import LoadingMark from "../ui/LoadingMark";
import { personDisplayName } from "../lib/display-name";

const SECTION_PERMISSION: Record<string, string> = {
  company: "company.read",
  structure: "structure.manage",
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
  const [error, setError] = useState("");
  const [accessDirty, setAccessDirty] = useState(false);
  const [pendingLeave, setPendingLeave] = useState<string | null>(null);
  const [displayName, setDisplayName] = useState<string | undefined>(undefined);
  const orgId = user?.memberships?.[0]?.organization.id;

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
    void loadWorkspace().catch((err) =>
      setError(err instanceof Error ? err.message : "Could not load workspace."),
    );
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

  const permissions = workspace?.permissions || [];
  const needed = SECTION_PERMISSION[section];
  const userSlug = orgSlugFromUser(user);
  const navTo = (path: string) => orgPath(slug, path);

  if (userSlug && slug && userSlug !== slug) {
    return <Navigate to={orgPath(userSlug, rest)} replace />;
  }

  const canOpenCompany = can(permissions, "company.read") || can(permissions, "company.manage");
  if (workspace && section === "tools") {
    return <Navigate to={navTo("access")} replace />;
  }
  if (workspace && section === "company" && !canOpenCompany) {
    return <Navigate to={navTo("")} replace />;
  }
  if (
    workspace &&
    section !== "company" &&
    section !== "profile" &&
    needed &&
    !can(permissions, needed)
  ) {
    return <Navigate to={navTo("")} replace />;
  }
  if (workspace?.role === "org_admin" && !workspace.organization.onboardingComplete) {
    return <Navigate to={navTo("onboard")} replace />;
  }
  if (workspace && workspace.role !== "org_admin" && workspace.profileComplete === false) {
    if (section !== "complete-profile") {
      return <Navigate to={navTo("complete-profile")} replace />;
    }
  }
  if (
    workspace &&
    section === "complete-profile" &&
    (workspace.role === "org_admin" || workspace.profileComplete !== false)
  ) {
    return <Navigate to={navTo("")} replace />;
  }

  const org = workspace?.organization;
  const navRoot = workspace?.access?.navigation || [];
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
      orgName={org?.name || user?.memberships?.[0]?.organization.name || "Organization"}
      logoUrl={org?.logoUrl}
      userName={resolvedUserName}
      mySpace={mySpace}
      orgBase={navTo("")}
      profilePath={navTo("profile")}
      onNavigate={allowNav}
    >
      {error ? <p className="error">{error}</p> : null}
      {!workspace ? <LoadingMark label="Loading workspace" /> : null}
      {workspace && section === "home" ? <OrgMySpacePage workspace={workspace} /> : null}
      {workspace && section === "profile" ? (
        <OrgProfilePage
          roleName={workspace.access?.roleDetail.name || workspace.role}
          onError={setError}
          onUserNameChange={setDisplayName}
        />
      ) : null}
      {workspace && section === "complete-profile" ? (
        <OrgCompleteProfilePage onError={setError} />
      ) : null}
      {workspace && section === "overview" ? <OrgOverviewPage onError={setError} /> : null}
      {workspace && section === "access" ? (
        <OrgAccessPage
          permissions={permissions}
          onError={setError}
          onDirtyChange={setAccessDirty}
        />
      ) : null}
      {workspace && section === "audit" ? (
        <OrgAuditPage permissions={permissions} onError={setError} />
      ) : null}
      {workspace && section === "leave" ? (
        <OrgPlaceholderPage
          title="Leave Management"
          description="Request, approve, and track leave for the people this role can see."
        />
      ) : null}
      {workspace && section === "attendance" ? (
        <OrgPlaceholderPage
          title="Team Attendance"
          description="Attendance, holidays, and extra work for the people this role can see."
        />
      ) : null}
      {workspace && section === "payroll" ? (
        <OrgPlaceholderPage
          title="Payroll"
          description="Salary configuration, payroll runs, and payslips."
        />
      ) : null}
      {workspace && section === "knowledge" ? (
        <OrgPlaceholderPage
          title="Policies & links"
          description="Company policies and important links for employees."
        />
      ) : null}
      {workspace && section === "company" ? (
        <>
          {can(permissions, "company.manage") || can(permissions, "company.read") ? (
            <CompanyTab
              workspace={workspace}
              canEdit={can(permissions, "company.manage")}
              onSaved={setWorkspace}
              onError={setError}
            />
          ) : null}
          <OrgCompanyPage
            permissions={permissions}
            onError={setError}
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
      {workspace && section === "settings" ? (
        <OrgSettingsPage
          organization={workspace.organization}
          onOrganizationChange={(organization) =>
            setWorkspace((current) => (current ? { ...current, organization } : current))
          }
          onError={setError}
        />
      ) : null}
      {workspace && section === "structure" ? (
        <StructureTab
          currency={org?.currency || "INR"}
          permissions={permissions}
          onError={setError}
        />
      ) : null}
      {workspace && section === "people" && inviteId ? (
        <OrgEmployeePage inviteId={inviteId} permissions={permissions} onError={setError} />
      ) : null}
      {workspace && section === "people" && personId ? (
        <OrgEmployeePage personId={personId} permissions={permissions} onError={setError} />
      ) : null}
      {workspace && section === "people" && !personId && !inviteId ? (
        <PeopleTab orgSlug={slug} permissions={permissions} onError={setError} />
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
                  if (to === "/login") {
                    logout();
                    navigate("/login");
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
  onError,
}: {
  workspace: Workspace;
  canEdit: boolean;
  onSaved: (workspace: Workspace) => void;
  onError: (value: string) => void;
}) {
  const [form, setForm] = useState<CompanyForm>(companyFormFromOrg(workspace.organization));
  const [saved, setSaved] = useState<CompanyForm>(companyFormFromOrg(workspace.organization));
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");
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
    Boolean(form.logoDataUrl);

  const startEdit = () => {
    if (!canEdit) {
      return;
    }
    setNotice("");
    onError("");
    setEditing(true);
  };

  const cancelEdit = () => {
    setForm(saved);
    setEditing(false);
    setNotice("");
    onError("");
  };

  const onSubmit = submitHandler(async () => {
    if (!editing || !canEdit) {
      return;
    }
    if (!form.legalName.trim()) {
      onError("Legal name is required.");
      return;
    }
    if (isIndiaCountry(form.country) && !form.cin.trim()) {
      onError("CIN is required for Indian organizations.");
      return;
    }
    setSaving(true);
    try {
      let nextForm = form;
      if (form.logoDataUrl) {
        const logo = await api<{ success: true; data: { logoUrl: string } }>(
          "/api/org/profile/logo",
          {
            method: "POST",
            body: JSON.stringify({ dataUrl: form.logoDataUrl }),
          },
        );
        nextForm = { ...form, logoUrl: logo.data.logoUrl, logoDataUrl: null };
        setForm(nextForm);
        patchStoredOrg({ logoUrl: logo.data.logoUrl });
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
      setNotice("Organization profile saved.");
    } finally {
      setSaving(false);
    }
  }, onError);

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
          setNotice("");
        }}
        onError={onError}
        required={isIndiaCountry(form.country) ? ["cin", "legalName"] : ["legalName"]}
      />
      {notice ? <p className="notice">{notice}</p> : null}
      {editing ? (
        <div className="hero-actions">
          <Button type="button" variant="ghost" onClick={cancelEdit} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || !dirty}>
            {saving ? "Saving…" : dirty ? "Save" : "Saved"}
          </Button>
        </div>
      ) : null}
    </form>
  );
}

function StructureTab({
  currency,
  permissions,
  onError,
}: {
  currency: string;
  permissions: string[];
  onError: (value: string) => void;
}) {
  const [pane, setPane] = useState<"departments" | "positions" | "roles" | "grades">("departments");
  const [grades, setGrades] = useState<SalaryGrade[]>([]);
  const [notice, setNotice] = useState("");
  const [grade, setGrade] = useState({
    name: "",
    code: "",
    minAmount: "",
    maxAmount: "",
    description: "",
  });

  const load = async () => {
    const gradeBody = await api<{ success: true; data: SalaryGrade[] }>("/api/org/salary-grades");
    setGrades(gradeBody.data);
  };

  useEffect(() => {
    void load().catch((err) =>
      onError(err instanceof Error ? err.message : "Could not load structure."),
    );
  }, [onError]);

  const after = async (message: string) => {
    setNotice(message);
    await load();
  };

  const switchPane = (next: "departments" | "positions" | "roles" | "grades") => {
    setPane(next);
    setNotice("");
  };

  const addGrade = submitHandler(async () => {
    const body = await api<{ success: true; message: string; data: SalaryGrade }>(
      "/api/org/salary-grades",
      {
        method: "POST",
        body: JSON.stringify({
          name: grade.name,
          code: grade.code || null,
          minAmount: grade.minAmount ? Number(grade.minAmount) : null,
          maxAmount: grade.maxAmount ? Number(grade.maxAmount) : null,
          currency,
          description: grade.description || null,
        }),
      },
    );
    setGrade({ name: "", code: "", minAmount: "", maxAmount: "", description: "" });
    // Keep salary levels local to this pane — do not wait on a full reload to show the row.
    setGrades((current) =>
      current.some((row) => row.id === body.data.id) ? current : [...current, body.data],
    );
    setNotice(body.message);
    setPane("grades");
    await load();
  }, onError);

  return (
    <section className="card">
      <div className="god-section-head">
        <h2>Organization structure</h2>
        <p className="hint">
          Configure departments, optional job positions, job roles, and salary levels so people and
          payroll can plug in later.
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
        <button
          type="button"
          className={pane === "grades" ? "is-on" : ""}
          onClick={() => switchPane("grades")}
        >
          Salary levels
        </button>
      </div>
      {notice ? <p className="notice">{notice}</p> : null}

      {pane === "departments" ? (
        <OrgDepartmentsPage
          permissions={permissions}
          onError={onError}
          onChanged={() => {
            void load().catch((err) =>
              onError(err instanceof Error ? err.message : "Could not load structure."),
            );
          }}
        />
      ) : null}
      {pane === "positions" ? (
        <OrgJobPositionsPage
          permissions={permissions}
          onError={onError}
          onConfigureDepartments={() => switchPane("departments")}
        />
      ) : null}
      {pane === "roles" ? (
        <OrgJobRolesPage
          permissions={permissions}
          onError={onError}
          onConfigureDepartments={() => switchPane("departments")}
          onConfigurePositions={() => switchPane("positions")}
        />
      ) : null}

      {pane === "grades" ? (
        <>
          <form className="inline-add" onSubmit={addGrade}>
            <div className="grid-2">
              <label>
                Level name
                <input
                  value={grade.name}
                  onChange={(e) => setGrade({ ...grade, name: e.target.value })}
                  placeholder="Level A"
                  required
                />
              </label>
              <label>
                Code
                <input
                  value={grade.code}
                  onChange={(e) => setGrade({ ...grade, code: e.target.value })}
                  placeholder="L1"
                />
              </label>
            </div>
            <div className="grid-2">
              <label>
                Min ({currency})
                <input
                  inputMode="numeric"
                  value={grade.minAmount}
                  onChange={(e) => setGrade({ ...grade, minAmount: e.target.value })}
                  placeholder="500000"
                />
              </label>
              <label>
                Max ({currency})
                <input
                  inputMode="numeric"
                  value={grade.maxAmount}
                  onChange={(e) => setGrade({ ...grade, maxAmount: e.target.value })}
                  placeholder="800000"
                />
              </label>
            </div>
            <label>
              Description
              <input
                value={grade.description}
                onChange={(e) => setGrade({ ...grade, description: e.target.value })}
                placeholder="Optional notes"
              />
            </label>
            <Button type="submit">Add salary level</Button>
          </form>
          <ul className="org-list">
            {grades.length === 0 ? <li>No salary levels yet.</li> : null}
            {grades.map((row) => (
              <li key={`grade-${row.id}`}>
                <strong>{row.name}</strong>
                <span>
                  {[
                    row.code || null,
                    typeof row.minAmount === "number" || typeof row.maxAmount === "number"
                      ? `${row.currency || currency} ${row.minAmount ?? "—"} – ${row.maxAmount ?? "—"}`
                      : "Range not set",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                <button
                  type="button"
                  className="text-btn is-danger"
                  onClick={() =>
                    void api(`/api/org/salary-grades/${row.id}`, { method: "DELETE" })
                      .then(() => after("Salary level removed."))
                      .catch((err) =>
                        onError(err instanceof Error ? err.message : "Could not remove."),
                      )
                  }
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

function PeopleTab({
  orgSlug,
  permissions,
  onError,
}: {
  orgSlug: string;
  permissions: string[];
  onError: (value: string) => void;
}) {
  const orgName = readUser()?.memberships?.[0]?.organization.name;
  const canInvite = permissions.includes("people.invite");
  const [email, setEmail] = useState("");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [employeeNumber, setEmployeeNumber] = useState("");
  const [roleSlug, setRoleSlug] = useState("employee");
  const [departmentId, setDepartmentId] = useState("");
  const [notice, setNotice] = useState("");
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [people, setPeople] = useState<PeopleDirectory>({ members: [], pendingInvites: [] });

  const load = async () => {
    const [peopleBody, optionsBody] = await Promise.all([
      api<{ success: true; data: PeopleDirectory }>("/api/org/employees"),
      api<{ success: true; data: PeopleOptions }>("/api/org/employees/options"),
    ]);
    setPeople(peopleBody.data);
    setOptions(optionsBody.data);
    if (
      optionsBody.data.roles[0] &&
      !optionsBody.data.roles.some((role) => role.slug === roleSlug)
    ) {
      setRoleSlug(optionsBody.data.roles[0].slug);
    }
    if (!departmentId && optionsBody.data.departments[0]) {
      setDepartmentId(optionsBody.data.departments[0].id);
    }
  };

  useEffect(() => {
    void load().catch((err) =>
      onError(err instanceof Error ? err.message : "Could not load people."),
    );
  }, [onError]);

  const onSubmit = submitHandler(async () => {
    const body = await api<{ success: true; message: string; data: { id: string } }>(
      "/api/org/employees/invite",
      {
        method: "POST",
        body: JSON.stringify({
          email,
          firstName,
          lastName,
          employeeNumber,
          roleSlug,
          departmentId,
        }),
      },
    );
    setNotice(body.message);
    setEmail("");
    setFirstName("");
    setLastName("");
    setEmployeeNumber("");
    await load();
  }, onError);

  return (
    <div className="org-stack">
      {canInvite ? (
        <form className="card" onSubmit={onSubmit}>
          <div className="god-section-head">
            <h2>Onboard someone</h2>
            <p className="hint">
              Invite with first name, last name, employee ID, system access role, and department.
              Personal details are completed by the person after they join. Tool access comes from
              their department — configure it under Structure → Departments.
            </p>
          </div>
          <div className="grid-2">
            <label>
              First name
              <input value={firstName} onChange={(e) => setFirstName(e.target.value)} required />
            </label>
            <label>
              Last name
              <input value={lastName} onChange={(e) => setLastName(e.target.value)} required />
            </label>
          </div>
          <div className="grid-2">
            <label>
              Employee ID
              <input
                value={employeeNumber}
                onChange={(e) => setEmployeeNumber(e.target.value)}
                placeholder="EMP-0001"
                required
              />
            </label>
            <label>
              Work email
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
              System access role
              <select value={roleSlug} onChange={(e) => setRoleSlug(e.target.value)} required>
                {(options?.roles.length
                  ? options.roles
                  : [{ slug: "employee", name: "Employee", description: "" }]
                ).map((role) => (
                  <option key={role.slug} value={role.slug}>
                    {role.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Department
              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                required
              >
                <option value="">Select department</option>
                {(options?.departments || []).map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {notice ? <p className="notice">{notice}</p> : null}
          <Button type="submit">Send invite</Button>
        </form>
      ) : null}
      <section className="card">
        <h2>People</h2>
        <p className="hint">
          Open a person to review job details. Pending invites only keep inviter-owned fields;
          invitees finish personal details after login.
        </p>
        <ul className="org-list">
          {people.members.map((member) => (
            <li key={member.id}>
              <Link className="person-link" to={orgPath(orgSlug, `people/${member.id}`)}>
                <strong>
                  {personDisplayName(member.firstName, member.lastName, orgName, member.email)}
                </strong>
                <span>
                  {member.employeeNumber || "No ID"} · {member.email}
                </span>
                <span>
                  {member.roleName}
                  {member.department ? ` · ${member.department}` : ""}
                </span>
              </Link>
            </li>
          ))}
          {people.members.length > 0 && people.pendingInvites.length > 0 ? (
            <li className="people-split" aria-hidden="true">
              <span>Pending invites</span>
            </li>
          ) : null}
          {people.pendingInvites.map((invite) => {
            const name = personDisplayName(
              invite.firstName,
              invite.lastName,
              orgName,
              invite.email,
            );
            return (
              <li key={invite.id} className="is-pending">
                <Link className="person-link" to={orgPath(orgSlug, `people/invite/${invite.id}`)}>
                  <strong>{name || invite.email}</strong>
                  <span>
                    {invite.employeeNumber || "No ID"} · Pending invite · {invite.email}
                  </span>
                  <span>
                    {invite.roleName}
                    {invite.department ? ` · ${invite.department}` : ""}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
