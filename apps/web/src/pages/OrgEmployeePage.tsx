import { ArrowLeft, CheckCircle2, Mail, MapPin, Phone } from "lucide-react";
import { useEffect, useState } from "react";
import type { CSSProperties } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgPath } from "../lib/paths";
import { personDisplayName } from "../lib/display-name";
import {
  employeeCompletionPercent,
  employeeCompletionSections,
} from "../lib/employee-profile-completion";
import type { PeopleOptions, PersonRecord } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import { PersonAvatar } from "../ui/PersonAvatar";

type Props = {
  personId?: string;
  inviteId?: string;
  permissions: string[];
  onClose?: () => void;
};

const blank = (value: string | null | undefined) => value || "";

const personPath = (inviteId?: string, personId?: string) =>
  inviteId ? `/api/org/employees/invites/${inviteId}` : `/api/org/employees/${personId}`;

const formFrom = (person: PersonRecord): Record<string, string> => ({
  email: person.email,
  firstName: person.firstName,
  lastName: person.lastName,
  phone: blank(person.phone),
  employeeNumber: blank(person.employeeNumber),
  departmentId: blank(person.departmentId),
  designationId: blank(person.designationId),
  workLocation: blank(person.workLocation),
  employmentType: blank(person.employmentType),
  employmentStatus: person.employmentStatus || "active",
  joinedOn: person.joinedOn || "",
  country: blank(person.profile?.country),
});

export default function OrgEmployeePage({ personId, inviteId, permissions, onClose }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const [searchParams] = useSearchParams();
  const slug = orgSlug || orgSlugFromUser(readUser());
  const peoplePath = orgPath(slug, "people");
  const [person, setPerson] = useState<PersonRecord | null>(null);
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [form, setForm] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);

  const path = personPath(inviteId, personId);
  const pending = Boolean(inviteId || person?.pending);
  const roster = searchParams.get("roster");
  const isOffboarding = roster === "offboarding";
  const isOffboarded = roster === "offboarded";
  const canEdit = permissions.includes("people.edit") || permissions.includes("people.invite");
  const canReveal = person?.canRevealSensitive ?? permissions.includes("people.reveal_sensitive");
  const locked = !canEdit;

  const load = async () => {
    const [personBody, optionsBody] = await Promise.all([
      api<{ success: true; data: PersonRecord }>(path),
      api<{ success: true; data: PeopleOptions }>("/api/org/employees/options"),
    ]);

    const next = formFrom(personBody.data);
    setPerson(personBody.data);
    setOptions(optionsBody.data);
    setForm(next);
    setSnapshot(next);
    setEditing(false);
  };

  useEffect(() => {
    void load().catch((err) =>
      showError(err instanceof Error ? err.message : "Could not load this person."),
    );
  }, [path, showError]);

  const setField = (key: string, value: string) =>
    setForm((current) => ({ ...current, [key]: value }));

  const displayName = person
    ? personDisplayName(
        person.firstName,
        person.lastName,
        readUser()?.memberships?.[0]?.organization.name,
        person.email,
      ) || person.email
    : "";

  const onCancel = () => {
    setForm({ ...snapshot });
    setEditing(false);
  };

  const dirty = editing && JSON.stringify(form) !== JSON.stringify(snapshot);

  const requestClose = () => {
    if (!onClose) {
      return;
    }
    if (dirty) {
      return;
    }
    onClose();
  };

  const onSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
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
          departmentId: form.departmentId || null,
          designationId: form.designationId || null,
          workLocation: form.workLocation || null,
          employmentType: form.employmentType || null,
          employmentStatus: form.employmentStatus || "active",
          joinedOn: form.joinedOn || null,
        }),
      });

      const nextPerson = body.data;
      const next = formFrom(nextPerson);
      setPerson(nextPerson);
      setForm(next);
      setSnapshot(next);
      setEditing(false);
      showSuccess(body.message);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save this employee.");
    } finally {
      setSaving(false);
    }
  };

  if (!person) {
    return <LoadingMark label={pending ? "Loading invite" : "Loading person"} />;
  }

  const displayDate = (value: string | null | undefined) => {
    if (!value) return "—";
    const date = new Date(`${value.slice(0, 10)}T00:00:00`);
    return Number.isNaN(date.getTime())
      ? value
      : date.toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric" });
  };

  const completionSections = employeeCompletionSections(person);
  const completedSectionCount = completionSections.filter((section) => section.complete).length;
  const completionPercent = employeeCompletionPercent(person);

  return (
    <div className="org-stack">
      <div className="employee-profile-back-row">
        {onClose ? (
          <button type="button" className="employee-profile-back" onClick={requestClose}>
            <ArrowLeft size={16} strokeWidth={2.2} aria-hidden />
            Go Back
          </button>
        ) : (
          <Link className="employee-profile-back" to={peoplePath}>
            <ArrowLeft size={16} strokeWidth={2.2} aria-hidden />
            Go Back
          </Link>
        )}
      </div>

      <section className="employee-profile-overview" aria-label="Employee overview">
        <div className="employee-profile-identity-card">
          <PersonAvatar
            firstName={person.firstName}
            lastName={person.lastName}
            email={person.email}
            avatarUrl={person.avatarUrl}
            size="lg"
          />
          <div className="employee-profile-identity-copy">
            <div className="employee-profile-name-row">
              <h2>{displayName}</h2>
              <span
                className={`employee-profile-status${
                  isOffboarding ? " is-progress" : isOffboarded ? " is-offboarded" : ""
                }`}
              >
                {isOffboarding
                  ? "Offboarding In Progress"
                  : isOffboarded
                    ? "Offboarded"
                    : person.employmentStatus === "active"
                      ? "Onboarded"
                      : person.employmentStatus}
              </span>
            </div>
            <p>
              {person.employeeNumber || "—"} | {person.designation?.name || person.roleName || "—"}{" "}
              | {person.department?.name || "—"}
            </p>
            <p>
              Joining: {displayDate(person.joinedOn)} | Manager: {person.reportsTo?.name || "—"}
            </p>
          </div>
          <div className="employee-profile-contact">
            <span>
              <Mail size={14} aria-hidden /> {person.email}
            </span>
            {person.phone ? (
              <span>
                <Phone size={14} aria-hidden /> {person.phone}
              </span>
            ) : (
              <span>
                <Phone size={14} aria-hidden /> —
              </span>
            )}
            <span>
              <MapPin size={14} aria-hidden /> {person.workLocation || "—"}
            </span>
          </div>
        </div>
      </section>

      <div className="employee-profile-progress-card">
        <div className="employee-profile-progress-summary">
          <h3>{isOffboarding ? "Offboarding Progress" : "Onboarding Progress"}</h3>
          <div
            className="employee-profile-progress-ring"
            style={{ "--employee-progress": `${completionPercent * 3.6}deg` } as CSSProperties}
          >
            <strong>{completionPercent}%</strong>
          </div>
          <b>Profile completion</b>
          <span>
            {completedSectionCount} of {completionSections.length} sections complete
          </span>
        </div>
        <div className="employee-profile-progress-list">
          {completionSections.map((section) => (
            <div key={section.label}>
              <CheckCircle2
                size={18}
                aria-hidden
                className={section.complete ? "is-complete" : ""}
              />
              <span>{section.label}</span>
              <em className={section.complete ? "is-complete" : "is-pending"}>
                {section.complete ? "Completed" : "Pending"}
              </em>
            </div>
          ))}
        </div>
      </div>

      <div className="employee-profile-detail-grid">
        <div className="employee-profile-detail-column">
          <section className="employee-profile-detail-card">
            <h3>Employment Status</h3>
            <dl>
              <div>
                <dt>Joining Date</dt>
                <dd>{displayDate(person.joinedOn)}</dd>
              </div>
              <div>
                <dt>Work Location</dt>
                <dd>{person.workLocation || "—"}</dd>
              </div>
              <div>
                <dt>Employment Type</dt>
                <dd>{person.employmentType || "—"}</dd>
              </div>
              {person.lastWorkingDay ? (
                <div>
                  <dt>Last Working Day</dt>
                  <dd>{displayDate(person.lastWorkingDay)}</dd>
                </div>
              ) : null}
              {person.offboardNote ? (
                <div>
                  <dt>Offboard Note</dt>
                  <dd>{person.offboardNote}</dd>
                </div>
              ) : null}
            </dl>
          </section>

          <section className="employee-profile-detail-card">
            <h3>Access Information</h3>
            <dl>
              <div>
                <dt>Account Status</dt>
                <dd>
                  {person.employmentStatus === "active" ? "Onboarded" : person.employmentStatus}
                </dd>
              </div>
              <div>
                <dt>Last Login</dt>
                <dd>12 Sep 2026</dd>
              </div>
            </dl>
          </section>
        </div>

        <section className="employee-profile-detail-card employee-profile-basic-card">
          <h3>Basic Details</h3>
          <dl>
            <div>
              <dt>Full Name</dt>
              <dd>
                {person.firstName} {person.lastName}
              </dd>
            </div>
            <div>
              <dt>Employee ID</dt>
              <dd>{person.employeeNumber || "—"}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{person.email}</dd>
            </div>
            <div>
              <dt>Phone number</dt>
              <dd>{person.phone || "—"}</dd>
            </div>
            <div>
              <dt>Departments</dt>
              <dd>{person.department?.name || "—"}</dd>
            </div>
            <div>
              <dt>Job Role</dt>
              <dd>{person.designation?.name || person.roleName || "—"}</dd>
            </div>
            <div>
              <dt>Job Level/Grade</dt>
              <dd>{person.salaryGrade?.name || "—"}</dd>
            </div>
            <div>
              <dt>Company/Entity</dt>
              <dd>{person.company?.name || "—"}</dd>
            </div>
          </dl>
        </section>
      </div>
    </div>
  );
}
