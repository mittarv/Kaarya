import { useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { patchStoredOrg, readUser, refreshSession } from "../lib/auth";
import { applyColorScheme } from "../lib/colors";
import { submitHandler } from "../lib/catalog";
import { isIndiaCountry } from "../lib/country-options";
import { companyFormFromOrg, companyPayload, type CompanyForm } from "../lib/org";
import type {
  Department,
  Designation,
  HrmsModule,
  PeopleDirectory,
  PeopleOptions,
  SalaryGrade,
  Workspace,
} from "../lib/types";
import Button from "../ui/Button";
import CompanyFields from "../ui/CompanyFields";
import OrgShell from "../ui/OrgShell";
import OrgCompanyPage from "./OrgCompanyPage";
import OrgEmployeePage from "./OrgEmployeePage";

const SECTION_PERMISSION: Record<string, string> = {
  company: "company.read",
  tools: "tools.manage",
  structure: "structure.manage",
  people: "people.read",
};

const can = (permissions: string[] | undefined, permission: string) =>
  Boolean(permissions?.includes(permission));

export default function OrgHomePage() {
  const location = useLocation();
  const user = readUser();
  const rest = location.pathname.replace(/^\/app\/?/, "");
  const parts = rest ? rest.split("/").filter(Boolean) : [];
  const section = parts[0] || "home";
  const inviteId = section === "people" && parts[1] === "invite" ? parts[2] : undefined;
  const personId = section === "people" && parts[1] && parts[1] !== "invite" ? parts[1] : undefined;
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [error, setError] = useState("");

  const loadWorkspace = async () => {
    const body = await api<{ success: true; data: Workspace }>("/api/org/workspace");
    setWorkspace(body.data);
    return body.data;
  };

  useEffect(() => {
    const org = user?.memberships?.[0]?.organization;
    if (org?.colorScheme) {
      applyColorScheme(user?.colorScheme || org.colorScheme);
    }
    if (org?.id) {
      localStorage.setItem("hrms_org", org.id);
    }
    void loadWorkspace().catch((err) =>
      setError(err instanceof Error ? err.message : "Could not load workspace."),
    );
  }, [user?.colorScheme, user?.memberships?.[0]?.organization.id]);

  const permissions = workspace?.permissions || [];
  const needed = SECTION_PERMISSION[section];
  const canOpenCompany = can(permissions, "company.read") || can(permissions, "company.manage");
  if (workspace && section === "company" && !canOpenCompany) {
    return <Navigate to="/app" replace />;
  }
  if (workspace && section !== "company" && needed && !can(permissions, needed)) {
    return <Navigate to="/app" replace />;
  }
  if (workspace?.role === "org_admin" && !workspace.organization.onboardingComplete) {
    return <Navigate to="/app/onboard" replace />;
  }

  const org = workspace?.organization;
  const nav = [
    { to: "/app", label: "Overview", end: true },
    can(permissions, "company.read") || can(permissions, "company.manage")
      ? { to: "/app/company", label: "Company" }
      : null,
    can(permissions, "tools.manage") ? { to: "/app/tools", label: "Tools" } : null,
    can(permissions, "structure.manage") ? { to: "/app/structure", label: "Structure" } : null,
    can(permissions, "people.read") ? { to: "/app/people", label: "People" } : null,
  ].filter((item): item is { to: string; label: string; end?: boolean } => Boolean(item));

  return (
    <OrgShell
      orgName={org?.name || user?.memberships?.[0]?.organization.name || "Organization"}
      logoUrl={org?.logoUrl}
      userName={
        user
          ? [
              user.firstName,
              user.lastName &&
              user.lastName !== (org?.name || user.memberships?.[0]?.organization.name)
                ? user.lastName
                : "",
            ]
              .filter(Boolean)
              .join(" ") || user.email
          : undefined
      }
      nav={nav}
    >
      {error ? <p className="error">{error}</p> : null}
      {!workspace ? <p className="hint">Loading workspace…</p> : null}
      {workspace && section === "home" ? <Overview workspace={workspace} /> : null}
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
          <OrgCompanyPage permissions={permissions} onError={setError} />
        </>
      ) : null}
      {workspace && section === "tools" ? (
        <ToolsTab
          modules={workspace.catalog || workspace.modules}
          onSaved={setWorkspace}
          onError={setError}
        />
      ) : null}
      {workspace && section === "structure" ? (
        <StructureTab currency={org?.currency || "INR"} onError={setError} />
      ) : null}
      {workspace && section === "people" && inviteId ? (
        <OrgEmployeePage inviteId={inviteId} permissions={permissions} onError={setError} />
      ) : null}
      {workspace && section === "people" && personId ? (
        <OrgEmployeePage personId={personId} permissions={permissions} onError={setError} />
      ) : null}
      {workspace && section === "people" && !personId && !inviteId ? (
        <PeopleTab permissions={permissions} onError={setError} />
      ) : null}
    </OrgShell>
  );
}

function Overview({ workspace }: { workspace: Workspace }) {
  const { organization, modules, stats, role, permissions } = workspace;
  const staff = (permissions || []).length > 0;
  const employeeTools = modules.filter((module) => !module.employeeLocked);

  return (
    <>
      <header className="app-hero">
        <p className="eyebrow">
          {role === "org_admin" ? "Admin workspace" : staff ? "HR workspace" : "Employee workspace"}
        </p>
        <h1>{organization.name}</h1>
        <p className="lede">
          {role === "org_admin"
            ? "Modules enabled for this organization. Open a person to edit their details, department, and tools. Invite HR so they can onboard people the same way."
            : staff
              ? "You can onboard people, assign departments, and grant tools — same people work the admin can do."
              : "Tools your organization has opened for you."}
        </p>
        {staff ? (
          <dl className="god-stats">
            <div>
              <dt>People</dt>
              <dd>{stats.people}</dd>
            </div>
            <div>
              <dt>Departments</dt>
              <dd>{stats.departments}</dd>
            </div>
            <div>
              <dt>Salary levels</dt>
              <dd>{stats.salaryGrades}</dd>
            </div>
          </dl>
        ) : null}
      </header>
      <section className="card">
        <h2>{role === "org_admin" ? "Enabled modules" : "Your tools"}</h2>
        <p className="hint">
          {role === "org_admin"
            ? "These are the tools this organization has. Employee-facing ones are marked. You can still give a person extra tools from their profile."
            : employeeTools.length
              ? "Open a tool when it is ready. Placeholders for now."
              : "No tools yet. Ask your admin or HR."}
        </p>
        <div className="org-tool-grid">
          {(role === "org_admin" ? modules : employeeTools).map((module) => (
            <article key={module.id} className="org-tool-card">
              <h3>{module.name}</h3>
              <p>{module.description}</p>
              {role === "org_admin" ? (
                <span className="status-pill">
                  {module.employeeAccess ? "Employees can open" : "Admin only"}
                </span>
              ) : (
                <span className="status-pill">Coming soon</span>
              )}
            </article>
          ))}
        </div>
      </section>
    </>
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

  // Sync from workspace only while viewing. Never auto-exit edit mode on parent re-renders.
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

function ToolsTab({
  modules,
  onSaved,
  onError,
}: {
  modules: HrmsModule[];
  onSaved: (workspace: Workspace) => void;
  onError: (value: string) => void;
}) {
  const initial = useMemo(
    () =>
      Object.fromEntries(
        modules.map((module) => [
          module.id,
          Boolean(module.employeeAccess && !module.employeeLocked),
        ]),
      ),
    [modules],
  );
  const [access, setAccess] = useState<Record<string, boolean>>(initial);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setAccess(initial);
  }, [initial]);

  const onSubmit = submitHandler(async () => {
    setSaving(true);
    try {
      await api("/api/org/modules", {
        method: "PATCH",
        body: JSON.stringify({ employeeAccess: access }),
      });
      const body = await api<{ success: true; data: Workspace }>("/api/org/workspace");
      onSaved(body.data);
      setNotice("Employee tool access updated.");
    } finally {
      setSaving(false);
    }
  }, onError);

  return (
    <form className="card" onSubmit={onSubmit}>
      <div className="god-section-head">
        <h2>Employee tools</h2>
        <p className="hint">
          Defaults match employee-safe tools. Identity, company, and access stay admin-only. Check
          extra tools if people should open them.
        </p>
      </div>
      <div className="tool-list">
        {modules.map((module) => {
          const locked = Boolean(module.employeeLocked);
          return (
            <label key={module.id} className={`tool-row ${locked ? "is-locked" : ""}`}>
              <input
                type="checkbox"
                checked={locked ? false : Boolean(access[module.id])}
                disabled={locked}
                onChange={(event) =>
                  setAccess((current) => ({ ...current, [module.id]: event.target.checked }))
                }
              />
              <span>
                <strong>{module.name}</strong>
                <small>
                  {locked
                    ? "Admin only"
                    : module.employeeDefault
                      ? "Usually for employees"
                      : "Off for employees unless you check it"}
                </small>
                <em>{module.description}</em>
              </span>
            </label>
          );
        })}
      </div>
      {notice ? <p className="notice">{notice}</p> : null}
      <Button type="submit" disabled={saving}>
        {saving ? "Saving…" : "Save employee access"}
      </Button>
    </form>
  );
}

function StructureTab({
  currency,
  onError,
}: {
  currency: string;
  onError: (value: string) => void;
}) {
  const [pane, setPane] = useState<"departments" | "grades" | "titles">("departments");
  const [departments, setDepartments] = useState<Department[]>([]);
  const [grades, setGrades] = useState<SalaryGrade[]>([]);
  const [titles, setTitles] = useState<Designation[]>([]);
  const [notice, setNotice] = useState("");
  const [dept, setDept] = useState({ name: "", code: "", description: "" });
  const [grade, setGrade] = useState({
    name: "",
    code: "",
    minAmount: "",
    maxAmount: "",
    description: "",
  });
  const [title, setTitle] = useState({
    name: "",
    departmentId: "",
    salaryGradeId: "",
    description: "",
  });

  const load = async () => {
    const [deptBody, gradeBody, titleBody] = await Promise.all([
      api<{ success: true; data: Department[] }>("/api/org/departments"),
      api<{ success: true; data: SalaryGrade[] }>("/api/org/salary-grades"),
      api<{ success: true; data: Designation[] }>("/api/org/designations"),
    ]);
    setDepartments(deptBody.data);
    setGrades(gradeBody.data);
    setTitles(titleBody.data);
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

  const switchPane = (next: "departments" | "grades" | "titles") => {
    setPane(next);
    setNotice("");
  };

  const addDept = submitHandler(async () => {
    const body = await api<{ success: true; message: string }>("/api/org/departments", {
      method: "POST",
      body: JSON.stringify(dept),
    });
    setDept({ name: "", code: "", description: "" });
    await after(body.message);
  }, onError);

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

  const addTitle = submitHandler(async () => {
    const body = await api<{ success: true; message: string }>("/api/org/designations", {
      method: "POST",
      body: JSON.stringify({
        name: title.name,
        departmentId: title.departmentId || null,
        salaryGradeId: title.salaryGradeId || null,
        description: title.description || null,
      }),
    });
    setTitle({ name: "", departmentId: "", salaryGradeId: "", description: "" });
    await after(body.message);
  }, onError);

  return (
    <section className="card">
      <div className="god-section-head">
        <h2>Organization structure</h2>
        <p className="hint">
          Departments, salary levels, and job titles stay separate so payroll and people can plug in
          later.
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
          className={pane === "grades" ? "is-on" : ""}
          onClick={() => switchPane("grades")}
        >
          Salary levels
        </button>
        <button
          type="button"
          className={pane === "titles" ? "is-on" : ""}
          onClick={() => switchPane("titles")}
        >
          Job titles
        </button>
      </div>
      {notice ? <p className="notice">{notice}</p> : null}

      {pane === "departments" ? (
        <>
          <form className="inline-add" onSubmit={addDept}>
            <div className="grid-2">
              <label>
                Name
                <input
                  value={dept.name}
                  onChange={(e) => setDept({ ...dept, name: e.target.value })}
                  required
                />
              </label>
              <label>
                Code
                <input
                  value={dept.code}
                  onChange={(e) => setDept({ ...dept, code: e.target.value })}
                  placeholder="ENG"
                />
              </label>
            </div>
            <label>
              Description
              <input
                value={dept.description}
                onChange={(e) => setDept({ ...dept, description: e.target.value })}
              />
            </label>
            <Button type="submit">Add department</Button>
          </form>
          <ul className="org-list">
            {departments.length === 0 ? <li>No departments yet.</li> : null}
            {departments.map((row) => (
              <li key={`dept-${row.id}`}>
                <strong>{row.name}</strong>
                <span>{row.code || "No code"}</span>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() =>
                    void api(`/api/org/departments/${row.id}`, { method: "DELETE" })
                      .then(() => after("Department removed."))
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
                  className="text-btn"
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

      {pane === "titles" ? (
        <>
          <form className="inline-add" onSubmit={addTitle}>
            <label>
              Job title
              <input
                value={title.name}
                onChange={(e) => setTitle({ ...title, name: e.target.value })}
                required
              />
            </label>
            <div className="grid-2">
              <label>
                Department
                <select
                  value={title.departmentId}
                  onChange={(e) => setTitle({ ...title, departmentId: e.target.value })}
                >
                  <option value="">None</option>
                  {departments.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Salary level
                <select
                  value={title.salaryGradeId}
                  onChange={(e) => setTitle({ ...title, salaryGradeId: e.target.value })}
                >
                  <option value="">None</option>
                  {grades.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label>
              Description
              <input
                value={title.description}
                onChange={(e) => setTitle({ ...title, description: e.target.value })}
              />
            </label>
            <Button type="submit">Add job title</Button>
          </form>
          <ul className="org-list">
            {titles.length === 0 ? <li>No job titles yet.</li> : null}
            {titles.map((row) => (
              <li key={`title-${row.id}`}>
                <strong>{row.name}</strong>
                <span>
                  {[row.department?.name, row.salaryGrade?.name].filter(Boolean).join(" · ") ||
                    "Unlinked"}
                </span>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() =>
                    void api(`/api/org/designations/${row.id}`, { method: "DELETE" })
                      .then(() => after("Job title removed."))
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
  permissions,
  onError,
}: {
  permissions: string[];
  onError: (value: string) => void;
}) {
  const navigate = useNavigate();
  const canInvite = permissions.includes("people.invite");
  const [email, setEmail] = useState("");
  const [roleSlug, setRoleSlug] = useState("employee");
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
        body: JSON.stringify({ email, roleSlug }),
      },
    );
    setNotice(body.message);
    setEmail("");
    if (body.data?.id) {
      navigate(`/app/people/invite/${body.data.id}`);
      return;
    }
    await load();
  }, onError);

  return (
    <div className="org-stack">
      {canInvite ? (
        <form className="card" onSubmit={onSubmit}>
          <div className="god-section-head">
            <h2>Onboard someone</h2>
            <p className="hint">
              Admin can invite HR or employees. HR can invite employees. They get an email to join,
              then you can fill their profile.
            </p>
          </div>
          <label>
            Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          <label>
            Role
            <select value={roleSlug} onChange={(e) => setRoleSlug(e.target.value)}>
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
          {notice ? <p className="notice">{notice}</p> : null}
          <Button type="submit">Send invite</Button>
        </form>
      ) : null}
      <section className="card">
        <h2>People</h2>
        <p className="hint">
          Open a person or a pending invite to edit employee ID, personal details, department, and
          tools.
        </p>
        <ul className="org-list">
          {people.members.map((member) => (
            <li key={member.id}>
              <Link className="person-link" to={`/app/people/${member.id}`}>
                <strong>
                  {member.firstName} {member.lastName}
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
          {people.pendingInvites.map((invite) => {
            const name = [invite.firstName, invite.lastName].filter(Boolean).join(" ");
            return (
              <li key={invite.id}>
                <Link className="person-link" to={`/app/people/invite/${invite.id}`}>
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
