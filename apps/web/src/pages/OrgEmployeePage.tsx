import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgPath } from "../lib/paths";
import { submitHandler } from "../lib/catalog";
import { personDisplayName } from "../lib/display-name";
import type { PeopleOptions, PersonRecord } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";

type Props = {
  personId?: string;
  inviteId?: string;
  permissions: string[];
};

const blank = (value: string | null | undefined) => value || "";

const personPath = (inviteId?: string, personId?: string) =>
  inviteId ? `/api/org/employees/invites/${inviteId}` : `/api/org/employees/${personId}`;

export default function OrgEmployeePage({ personId, inviteId, permissions }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const slug = orgSlug || orgSlugFromUser(readUser());
  const peoplePath = orgPath(slug, "people");
  const canEdit = permissions.includes("people.edit");
  const [person, setPerson] = useState<PersonRecord | null>(null);
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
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
  };

  useEffect(() => {
    void load().catch((err) =>
      showError(err instanceof Error ? err.message : "Could not load this person."),
    );
  }, [personId, inviteId, showError]);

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
          roleSlug: isAdmin ? form.roleSlug : undefined,
          jobPositionId: isAdmin ? undefined : form.jobPositionId || null,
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
      showSuccess(body.message);
    } finally {
      setSaving(false);
    }
  }, showError);

  if (!person) {
    return <LoadingMark label={pending ? "Loading invite" : "Loading person"} />;
  }

  const displayName =
    personDisplayName(
      person.firstName,
      person.lastName,
      readUser()?.memberships?.[0]?.organization.name,
      person.email,
    ) || person.email;
  const isAdmin = person.roleSlug === "org_admin";
  const positionOptions = (options?.jobPositions ?? []).filter(
    (row) => !form.departmentId || row.departmentId === form.departmentId,
  );
  const selectedPosition = options?.jobPositions.find((row) => row.id === form.jobPositionId);
  if (selectedPosition && !positionOptions.some((row) => row.id === selectedPosition.id)) {
    positionOptions.unshift(selectedPosition);
  }
  const titleOptions = (options?.designations ?? []).filter(
    (row) => !form.departmentId || !row.departmentId || row.departmentId === form.departmentId,
  );
  const selectedTitle = options?.designations.find((row) => row.id === form.designationId);
  if (selectedTitle && !titleOptions.some((row) => row.id === selectedTitle.id)) {
    titleOptions.unshift(selectedTitle);
  }

  return (
    <div className="org-stack">
      <header className="app-hero person-hero">
        <p className="eyebrow">
          <Link to={peoplePath}>People</Link>
        </p>
        <div className="person-hero-row">
          <PersonAvatar
            firstName={person.firstName}
            lastName={person.lastName}
            email={person.email}
            avatarUrl={person.avatarUrl}
            size="lg"
          />
          <div>
            <h1>{displayName}</h1>
            <p className="lede">
              {pending
                ? "Inviter sets name, employee ID, department, and job position. Personal details are filled after login · "
                : ""}
              {person.employeeNumber || "No employee ID yet"} ·{" "}
              {person.jobPosition?.name || person.roleName}
              {person.department ? ` · ${person.department.name}` : ""}
            </p>
          </div>
        </div>
      </header>

      <form className="card" onSubmit={onSave}>
        <div className="god-section-head">
          <h2>Identity and job</h2>
          <p className="hint">
            {pending
              ? "Inviter sets name, employee ID, department, and job position. Access comes from that position."
              : "Employee ID, name, department, job position, and optional job role title."}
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
          {isAdmin ? (
            <label>
              Access
              <input value="Admin (full access)" disabled />
            </label>
          ) : (
            <label>
              Job position
              <select
                value={form.jobPositionId}
                onChange={(e) => set("jobPositionId", e.target.value)}
                disabled={!canEdit}
                required={pending}
              >
                <option value="">{pending ? "Select job position" : "Unassigned"}</option>
                {positionOptions.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Department
            <select
              value={form.departmentId}
              onChange={(e) => {
                const departmentId = e.target.value;
                const current = options?.designations.find((row) => row.id === form.designationId);
                const currentPosition = options?.jobPositions.find(
                  (row) => row.id === form.jobPositionId,
                );
                const keep = !current?.departmentId || current.departmentId === departmentId;
                const keepPosition =
                  !currentPosition?.departmentId || currentPosition.departmentId === departmentId;
                setForm((prev) => ({
                  ...prev,
                  departmentId,
                  designationId: keep ? prev.designationId : "",
                  jobPositionId: keepPosition ? prev.jobPositionId : "",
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
        </>
      ) : null}
    </div>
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
    jobPositionId: blank(person.jobPositionId),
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
