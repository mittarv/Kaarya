import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { submitHandler } from "../lib/catalog";
import type { PeopleOptions, PersonRecord, PersonTool } from "../lib/types";
import Button from "../ui/Button";

type Props = {
  personId?: string;
  inviteId?: string;
  permissions: string[];
  onError: (value: string) => void;
};

const blank = (value: string | null | undefined) => value || "";

const personPath = (inviteId?: string, personId?: string) =>
  inviteId ? `/api/org/employees/invites/${inviteId}` : `/api/org/employees/${personId}`;

export default function OrgEmployeePage({ personId, inviteId, permissions, onError }: Props) {
  const canEdit = permissions.includes("people.edit");
  const canTools = permissions.includes("people.tools");
  const [person, setPerson] = useState<PersonRecord | null>(null);
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [access, setAccess] = useState<Record<string, boolean>>({});
  const path = personPath(inviteId, personId);
  const pending = Boolean(inviteId || person?.pending);

  const load = async () => {
    const [personBody, optionsBody] = await Promise.all([
      api<{ success: true; data: PersonRecord }>(path),
      api<{ success: true; data: PeopleOptions }>("/api/org/employees/options"),
    ]);
    setPerson(personBody.data);
    setOptions(optionsBody.data);
    setForm(formFrom(personBody.data));
    setAccess(Object.fromEntries(personBody.data.tools.map((tool) => [tool.id, tool.allowed])));
  };

  useEffect(() => {
    void load().catch((err) =>
      onError(err instanceof Error ? err.message : "Could not load this person."),
    );
  }, [personId, inviteId, onError]);

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));

  const onSave = submitHandler(async () => {
    setSaving(true);
    try {
      const body = await api<{ success: true; message: string; data: PersonRecord }>(path, {
        method: "PATCH",
        body: JSON.stringify({
          email: pending ? form.email : undefined,
          firstName: form.firstName,
          lastName: form.lastName,
          phone: form.phone || null,
          employeeNumber: form.employeeNumber || null,
          roleSlug: form.roleSlug,
          departmentId: form.departmentId || null,
          designationId: form.designationId || null,
          salaryGradeId: form.salaryGradeId || null,
          employmentType: form.employmentType || null,
          employmentStatus: form.employmentStatus,
          joinedOn: form.joinedOn || null,
          workLocation: form.workLocation || null,
          dateOfBirth: form.dateOfBirth || null,
          gender: form.gender || null,
          nationality: form.nationality || null,
          maritalStatus: form.maritalStatus || null,
          personalEmail: form.personalEmail || null,
          bloodGroup: form.bloodGroup || null,
          emergencyContactName: form.emergencyContactName || null,
          emergencyContactPhone: form.emergencyContactPhone || null,
          emergencyContactRelation: form.emergencyContactRelation || null,
          addressLine1: form.addressLine1 || null,
          addressLine2: form.addressLine2 || null,
          city: form.city || null,
          state: form.state || null,
          postalCode: form.postalCode || null,
          country: form.country || null,
        }),
      });
      setPerson(body.data);
      setForm(formFrom(body.data));
      setNotice(body.message);
    } finally {
      setSaving(false);
    }
  }, onError);

  const onSaveTools = submitHandler(async () => {
    setSaving(true);
    try {
      const body = await api<{ success: true; message: string; data: PersonRecord }>(
        `${path}/tools`,
        {
          method: "PATCH",
          body: JSON.stringify({ access }),
        },
      );
      setPerson(body.data);
      setNotice(body.message);
    } finally {
      setSaving(false);
    }
  }, onError);

  if (!person) {
    return <p className="hint">{pending ? "Loading invite…" : "Loading person…"}</p>;
  }

  const isAdmin = person.roleSlug === "org_admin";
  const displayName = [person.firstName, person.lastName].filter(Boolean).join(" ") || person.email;
  const roleChoices = [
    { slug: person.roleSlug, name: person.roleName },
    ...(options?.roles.filter((role) => role.slug !== person.roleSlug) ?? []),
  ];
  const titleOptions = (options?.designations ?? []).filter(
    (row) => !form.departmentId || !row.departmentId || row.departmentId === form.departmentId,
  );
  const selectedTitle = options?.designations.find((row) => row.id === form.designationId);
  if (selectedTitle && !titleOptions.some((row) => row.id === selectedTitle.id)) {
    titleOptions.unshift(selectedTitle);
  }

  return (
    <div className="org-stack">
      <header className="app-hero">
        <p className="eyebrow">
          <Link to="/app/people">People</Link>
        </p>
        <h1>{displayName}</h1>
        <p className="lede">
          {pending
            ? "Pending invite · inviter sets name, employee ID, role, and department. Personal details are filled after login · "
            : ""}
          {person.employeeNumber || "No employee ID yet"} · {person.roleName}
          {person.department ? ` · ${person.department.name}` : ""}
        </p>
      </header>

      <form className="card" onSubmit={onSave}>
        <div className="god-section-head">
          <h2>Identity and job</h2>
          <p className="hint">
            {pending
              ? "Inviter-owned fields only. Tools inherit from the department — configure them under Structure → Departments."
              : "Employee ID, name, department, job role, and system access role. Tools inherit from the department unless overridden."}
          </p>
        </div>
        <div className="grid-2">
          <label>
            First name
            <input
              value={form.firstName}
              onChange={(e) => set("firstName", e.target.value)}
              disabled={!canEdit}
              required
            />
          </label>
          <label>
            Last name
            <input
              value={form.lastName}
              onChange={(e) => set("lastName", e.target.value)}
              disabled={!canEdit}
              required
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            Employee ID
            <input
              value={form.employeeNumber}
              onChange={(e) => set("employeeNumber", e.target.value)}
              disabled={!canEdit}
              placeholder="EMP-0001"
              required
            />
          </label>
          <label>
            Work email
            <input
              type="email"
              value={pending ? form.email : person.email}
              onChange={(e) => set("email", e.target.value)}
              disabled={!canEdit || !pending}
              required={pending}
            />
          </label>
        </div>
        <div className="grid-2">
          <label>
            System access role
            <select
              value={form.roleSlug}
              onChange={(e) => set("roleSlug", e.target.value)}
              disabled={!canEdit}
              required
            >
              {roleChoices.map((role) => (
                <option key={role.slug} value={role.slug}>
                  {role.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Department
            <select
              value={form.departmentId}
              onChange={(e) => {
                const departmentId = e.target.value;
                const current = options?.designations.find((row) => row.id === form.designationId);
                const keep = !current?.departmentId || current.departmentId === departmentId;
                setForm((prev) => ({
                  ...prev,
                  departmentId,
                  designationId: keep ? prev.designationId : "",
                }));
              }}
              disabled={!canEdit}
              required={pending}
            >
              <option value="">{pending ? "Select department" : "Unassigned"}</option>
              {options?.departments.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {pending ? null : (
          <>
            <div className="grid-2">
              <label>
                Phone
                <input
                  value={form.phone}
                  onChange={(e) => set("phone", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
              <label>
                Job role
                <select
                  value={form.designationId}
                  onChange={(e) => set("designationId", e.target.value)}
                  disabled={!canEdit}
                >
                  <option value="">Unassigned</option>
                  {titleOptions.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid-2">
              <label>
                Salary level
                <select
                  value={form.salaryGradeId}
                  onChange={(e) => set("salaryGradeId", e.target.value)}
                  disabled={!canEdit}
                >
                  <option value="">Unassigned</option>
                  {options?.salaryGrades.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Employment type
                <select
                  value={form.employmentType}
                  onChange={(e) => set("employmentType", e.target.value)}
                  disabled={!canEdit}
                >
                  <option value="">Not set</option>
                  <option value="full_time">Full time</option>
                  <option value="part_time">Part time</option>
                  <option value="intern">Intern</option>
                  <option value="contract">Contract</option>
                </select>
              </label>
            </div>
            <div className="grid-2">
              <label>
                Status
                <select
                  value={form.employmentStatus}
                  onChange={(e) => set("employmentStatus", e.target.value)}
                  disabled={!canEdit}
                >
                  <option value="active">Active</option>
                  <option value="on_leave">On leave</option>
                  <option value="exited">Exited</option>
                </select>
              </label>
              <label>
                Join date
                <input
                  type="date"
                  value={form.joinedOn}
                  onChange={(e) => set("joinedOn", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
            </div>
            <label>
              Work location
              <input
                value={form.workLocation}
                onChange={(e) => set("workLocation", e.target.value)}
                disabled={!canEdit}
              />
            </label>
          </>
        )}
        {canEdit ? (
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : pending ? "Save invite details" : "Save job details"}
          </Button>
        ) : null}
      </form>

      {pending ? (
        <section className="card">
          <div className="god-section-head">
            <h2>Tools from department</h2>
            <p className="hint">
              Tool access is inherited from the department. Change it under Structure → Departments
              instead of per invite.
            </p>
          </div>
          <div className="tool-list">
            {person.tools
              .filter((tool) => !tool.locked)
              .map((tool) => (
                <div key={tool.id} className="tool-row">
                  <strong>{tool.name}</strong>
                  <span className="hint">
                    {tool.allowed ? "Allowed" : "Not allowed"} · via {tool.source || "department"}
                  </span>
                </div>
              ))}
          </div>
        </section>
      ) : null}

      {!pending ? (
        <>
          <form className="card" onSubmit={onSave}>
            <div className="god-section-head">
              <h2>Personal details</h2>
              <p className="hint">
                Optional for HR edits. Invitees complete required fields themselves after joining.
              </p>
            </div>
            <div className="grid-2">
              <label>
                Date of birth
                <input
                  type="date"
                  value={form.dateOfBirth}
                  onChange={(e) => set("dateOfBirth", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
              <label>
                Gender
                <select
                  value={form.gender}
                  onChange={(e) => set("gender", e.target.value)}
                  disabled={!canEdit}
                >
                  <option value="">Not set</option>
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="non_binary">Non-binary</option>
                  <option value="unspecified">Prefer not to say</option>
                </select>
              </label>
            </div>
            <div className="grid-2">
              <label>
                Nationality
                <input
                  value={form.nationality}
                  onChange={(e) => set("nationality", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
              <label>
                Marital status
                <select
                  value={form.maritalStatus}
                  onChange={(e) => set("maritalStatus", e.target.value)}
                  disabled={!canEdit}
                >
                  <option value="">Not set</option>
                  <option value="single">Single</option>
                  <option value="married">Married</option>
                  <option value="other">Other</option>
                </select>
              </label>
            </div>
            <div className="grid-2">
              <label>
                Personal email
                <input
                  type="email"
                  value={form.personalEmail}
                  onChange={(e) => set("personalEmail", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
              <label>
                Blood group
                <input
                  value={form.bloodGroup}
                  onChange={(e) => set("bloodGroup", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
            </div>
            <div className="grid-2">
              <label>
                Emergency contact
                <input
                  value={form.emergencyContactName}
                  onChange={(e) => set("emergencyContactName", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
              <label>
                Emergency phone
                <input
                  value={form.emergencyContactPhone}
                  onChange={(e) => set("emergencyContactPhone", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
            </div>
            <label>
              Relationship
              <input
                value={form.emergencyContactRelation}
                onChange={(e) => set("emergencyContactRelation", e.target.value)}
                disabled={!canEdit}
              />
            </label>
            <label>
              Address
              <input
                value={form.addressLine1}
                onChange={(e) => set("addressLine1", e.target.value)}
                disabled={!canEdit}
              />
            </label>
            <label>
              Address line 2
              <input
                value={form.addressLine2}
                onChange={(e) => set("addressLine2", e.target.value)}
                disabled={!canEdit}
              />
            </label>
            <div className="grid-2">
              <label>
                City
                <input
                  value={form.city}
                  onChange={(e) => set("city", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
              <label>
                State
                <input
                  value={form.state}
                  onChange={(e) => set("state", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
            </div>
            <div className="grid-2">
              <label>
                Postal code
                <input
                  value={form.postalCode}
                  onChange={(e) => set("postalCode", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
              <label>
                Country
                <input
                  value={form.country}
                  onChange={(e) => set("country", e.target.value)}
                  disabled={!canEdit}
                />
              </label>
            </div>
            {canEdit ? (
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save personal details"}
              </Button>
            ) : null}
          </form>

          <form className="card" onSubmit={onSaveTools}>
            <div className="god-section-head">
              <h2>Tools for this person</h2>
              <p className="hint">
                {isAdmin
                  ? "Admins have every tool."
                  : "Defaults come from the person's department. Use overrides here only for exceptions."}
              </p>
            </div>
            {isAdmin ? (
              <p className="notice">This person is an admin, so tool checkboxes do not apply.</p>
            ) : (
              <div className="tool-list">
                {person.tools.map((tool) => (
                  <ToolRow
                    key={tool.id}
                    tool={tool}
                    checked={Boolean(access[tool.id])}
                    disabled={!canTools || tool.locked}
                    onChange={(checked) =>
                      setAccess((current) => ({ ...current, [tool.id]: checked }))
                    }
                  />
                ))}
              </div>
            )}
            {canTools && !isAdmin ? (
              <Button type="submit" disabled={saving}>
                {saving ? "Saving…" : "Save tool access"}
              </Button>
            ) : null}
          </form>
        </>
      ) : null}

      {notice ? <p className="notice">{notice}</p> : null}
    </div>
  );
}

function ToolRow({
  tool,
  checked,
  disabled,
  onChange,
}: {
  tool: PersonTool;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className={`tool-row ${tool.locked ? "is-locked" : ""}`}>
      <input
        type="checkbox"
        checked={tool.locked ? false : checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <strong>{tool.name}</strong>
        <small>
          {tool.locked
            ? "Admin only"
            : tool.orgDefault
              ? "On by default for employees"
              : "Off by default"}
          {tool.inherited ? "" : " · Custom for this person"}
        </small>
        <em>{tool.description}</em>
      </span>
    </label>
  );
}

function formFrom(person: PersonRecord): Record<string, string> {
  return {
    email: person.email,
    firstName: person.firstName,
    lastName: person.lastName,
    phone: blank(person.phone),
    employeeNumber: blank(person.employeeNumber),
    roleSlug: person.roleSlug,
    departmentId: blank(person.departmentId),
    designationId: blank(person.designationId),
    salaryGradeId: blank(person.salaryGradeId),
    employmentType: blank(person.employmentType),
    employmentStatus: person.employmentStatus || "active",
    joinedOn: blank(person.joinedOn),
    workLocation: blank(person.workLocation),
    dateOfBirth: blank(person.profile.dateOfBirth),
    gender: blank(person.profile.gender),
    nationality: blank(person.profile.nationality),
    maritalStatus: blank(person.profile.maritalStatus),
    personalEmail: blank(person.profile.personalEmail),
    bloodGroup: blank(person.profile.bloodGroup),
    emergencyContactName: blank(person.profile.emergencyContactName),
    emergencyContactPhone: blank(person.profile.emergencyContactPhone),
    emergencyContactRelation: blank(person.profile.emergencyContactRelation),
    addressLine1: blank(person.profile.addressLine1),
    addressLine2: blank(person.profile.addressLine2),
    city: blank(person.profile.city),
    state: blank(person.profile.state),
    postalCode: blank(person.profile.postalCode),
    country: blank(person.profile.country),
  };
}
