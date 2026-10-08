import {
  ArrowLeft,
  Briefcase,
  Building2,
  FileText,
  Landmark,
  MapPin,
  PhoneCall,
  ShieldCheck,
  SlidersHorizontal,
  User,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { copyResidentialToPermanent, permanentMatchesResidential } from "../lib/same-address";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgPath } from "../lib/paths";
import { submitHandler } from "../lib/catalog";
import { dialCodeForCountry } from "../lib/country-options";
import { personDisplayName } from "../lib/display-name";
import SensitiveField, { fieldIsMasked, fieldRequiresRevealReason } from "../ui/SensitiveField";
import type { FieldSensitivityPolicy, PeopleOptions, PersonRecord } from "../lib/types";
import Button from "../ui/Button";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import OrgEmployeeDocuments from "../ui/OrgEmployeeDocuments";
import OrgEmployeeOffboard from "../ui/OrgEmployeeOffboard";
import { PersonAvatar } from "../ui/PersonAvatar";
import Select, { GENDER_OPTIONS } from "../ui/Select";
import CountrySelect from "../ui/CountrySelect";
import PhoneDialField from "../ui/PhoneDialField";
import ConfirmDialog from "../ui/ConfirmDialog";
import SettingsFold from "../ui/SettingsFold";
import {
  BANK_ACCOUNT_TYPE_OPTIONS,
  IDENTITY_DOCUMENT_OPTIONS,
  VERIFICATION_STATUS_OPTIONS,
  identityExpiryRule,
} from "../lib/profile-display";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import {
  employeeCompletionSections,
  employeeCompletionPercent,
} from "../lib/employee-profile-completion";

type Props = {
  personId?: string;
  inviteId?: string;
  permissions: string[];
  /** When set, Back/Close returns here instead of navigating as a full page. */
  onClose?: () => void;
};

const blank = (value: string | null | undefined) => value || "";

const personPath = (inviteId?: string, personId?: string) =>
  inviteId ? `/api/org/employees/invites/${inviteId}` : `/api/org/employees/${personId}`;

const displayDate = (value: string | null | undefined) => {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
};

function ReadField({
  label,
  value,
  children,
  empty = "—",
}: {
  label: string;
  value?: ReactNode;
  children?: ReactNode;
  empty?: string;
}) {
  const display =
    children ??
    (value !== undefined && value !== null && String(value).trim() !== "" ? value : empty);
  const isEmpty = display === empty;
  return (
    <div className={`employee-read-cell${isEmpty ? " is-empty" : ""}`}>
      <div className="employee-read-label">{label}</div>
      <div className={`employee-read-value${isEmpty ? " is-empty" : ""}`}>{display}</div>
    </div>
  );
}

export default function OrgEmployeePage({ personId, inviteId, permissions, onClose }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const slug = orgSlug || orgSlugFromUser(readUser());
  const peoplePath = orgPath(slug, "people");
  const canEdit = permissions.includes("people.edit");
  const canAssignLegalEntity =
    permissions.includes("legal_entity.manage") || permissions.includes("people.edit");
  const [person, setPerson] = useState<PersonRecord | null>(null);
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [sensitivityPolicies, setSensitivityPolicies] = useState<FieldSensitivityPolicy[]>([]);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [sameAsResidential, setSameAsResidential] = useState(false);
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [confirmCancelInvite, setConfirmCancelInvite] = useState(false);
  const [revealedFields, setRevealedFields] = useState<Set<string>>(new Set());
  const path = personPath(inviteId, personId);
  const pending = Boolean(inviteId || person?.pending);
  const countries = useCountryCatalog();

  const onCountryChange = (next: string) => {
    setForm((current) => ({ ...current, country: next }));
  };

  const load = async () => {
    const [personBody, optionsBody] = await Promise.all([
      api<{ success: true; data: PersonRecord }>(path),
      api<{ success: true; data: PeopleOptions }>("/api/org/employees/options"),
    ]);
    setPerson(personBody.data);
    const next = formFrom(personBody.data);
    setForm(next);
    setSnapshot(next);
    setSameAsResidential(permanentMatchesResidential(next));
    setEditing(false);
    setRevealedFields(new Set());
    setOptions(optionsBody.data);
  };

  useEffect(() => {
    void load().catch((err) =>
      showError(err instanceof Error ? err.message : "Could not load this person."),
    );
  }, [personId, inviteId, showError]);

  useEffect(() => {
    if (!person?.maskedFields?.length) {
      setSensitivityPolicies([]);
      return;
    }
    void api<{ success: true; data: { policies: FieldSensitivityPolicy[] } }>(
      "/api/org/field-sensitivity",
    )
      .then((body) => setSensitivityPolicies(body.data.policies))
      .catch(() => setSensitivityPolicies([]));
  }, [person?.maskedFields?.length, personId]);

  const masked = person?.maskedFields;
  const reasonFields = person?.revealRequiresReasonFields;
  const canReveal = person?.canRevealSensitive ?? permissions.includes("people.reveal_sensitive");

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const markRevealed = (key: string) =>
    setRevealedFields((current) => {
      if (current.has(key)) {
        return current;
      }
      const next = new Set(current);
      next.add(key);
      return next;
    });
  const fieldValue = (formKey: string, maskedKey?: string) => {
    if (maskedKey && fieldIsMasked(masked, maskedKey) && !revealedFields.has(maskedKey)) {
      return undefined;
    }
    const value = form[formKey] ?? "";
    if (value.includes("*")) {
      return undefined;
    }
    return value || null;
  };

  const onSave = submitHandler(async () => {
    setSaving(true);
    try {
      const body = await api<{ success: true; message: string; data: PersonRecord }>(path, {
        method: "PATCH",
        body: JSON.stringify({
          email: pending ? form.email : undefined,
          firstName: form.firstName,
          lastName: form.lastName,
          phone: fieldValue("phone", "phone"),
          employeeNumber: form.employeeNumber || null,
          roleSlug: isAdmin ? form.roleSlug : undefined,
          departmentId: form.departmentId || null,
          designationId: form.designationId || null,
          salaryGradeId: form.salaryGradeId || null,
          shiftTypeId: form.shiftTypeId || null,
          reportsToMembershipId: form.reportsToMembershipId || null,
          employmentType: form.employmentType || null,
          employmentStatus: form.employmentStatus,
          joinedOn: toDateOnly(form.joinedOn),
          confirmedOn: toDateOnly(form.confirmedOn),
          workLocation: form.workLocation || null,
          preferredName: form.preferredName || null,
          alternatePhone: fieldValue("alternatePhone", "profile.alternatePhone"),
          dateOfBirth: toDateOnly(fieldValue("dateOfBirth", "profile.dateOfBirth")),
          gender: form.gender || null,
          nationality: form.nationality || null,
          maritalStatus: form.maritalStatus || null,
          personalEmail: fieldValue("personalEmail", "profile.personalEmail"),
          bloodGroup: form.bloodGroup || null,
          emergencyContactName: fieldValue("emergencyContactName", "profile.emergencyContactName"),
          emergencyContactPhone: fieldValue(
            "emergencyContactPhone",
            "profile.emergencyContactPhone",
          ),
          emergencyContactRelation: form.emergencyContactRelation || null,
          emergencyContactAddress: form.emergencyContactAddress || null,
          addressLine1: fieldValue("addressLine1", "profile.addressLine1"),
          addressLine2: fieldValue("addressLine2", "profile.addressLine2"),
          city: fieldValue("city", "profile.city"),
          state: fieldValue("state", "profile.state"),
          postalCode: fieldValue("postalCode", "profile.postalCode"),
          country: form.country || null,
          permanentAddressLine1: form.permanentAddressLine1 || null,
          permanentAddressLine2: form.permanentAddressLine2 || null,
          permanentCity: form.permanentCity || null,
          permanentState: form.permanentState || null,
          permanentPostalCode: form.permanentPostalCode || null,
          permanentCountry: form.permanentCountry || null,
          identityDocumentType: form.identityDocumentType || null,
          identityIssuingCountry: form.identityIssuingCountry || null,
          identityExpiresOn:
            identityExpiryRule(form.identityDocumentType) === "none"
              ? null
              : toDateOnly(form.identityExpiresOn),
          identityVerificationStatus: form.identityVerificationStatus || null,
          bankAccountHolderName: form.bankAccountHolderName || null,
          bankName: form.bankName || null,
          bankCode: fieldValue("bankCode", "profile.bankCode"),
          bankBranch: form.bankBranch || null,
          bankAccountType: form.bankAccountType || null,
          bankVerificationStatus: form.bankVerificationStatus || null,
          bankAccountNumber: fieldValue("bankAccountNumber", "profile.bankAccountNumber"),
          governmentId: fieldValue("governmentId", "profile.governmentId"),
          taxIdentifier: fieldValue("taxIdentifier", "profile.taxIdentifier"),
          uan: fieldValue("uan", "profile.uan"),
          pfNumber: fieldValue("pfNumber", "profile.pfNumber"),
          esicNumber: fieldValue("esicNumber", "profile.esicNumber"),
          expectedUpdatedAt: person?.updatedAt || undefined,
          customFields: Object.fromEntries(
            Object.entries(form)
              .filter(([key]) => key.startsWith("custom:"))
              .filter(([key, value]) => {
                const maskedKey = `custom.${key.slice("custom:".length)}`;
                if (fieldIsMasked(masked, maskedKey) && !revealedFields.has(maskedKey)) {
                  return false;
                }
                return !value.includes("*");
              })
              .map(([key, value]) => [key.slice("custom:".length), value]),
          ),
        }),
      });
      let nextPerson = body.data;
      if (
        canAssignLegalEntity &&
        !pending &&
        person?.membershipId &&
        form.legalEntityId !== snapshot.legalEntityId
      ) {
        await api(`/api/org/employees/${person.membershipId}/legal-entity`, {
          method: "PUT",
          body: JSON.stringify({
            legalEntityId: form.legalEntityId || null,
            effectiveFrom: new Date().toISOString().slice(0, 10),
          }),
        });
        const refreshed = await api<{ success: true; data: PersonRecord }>(path);
        nextPerson = refreshed.data;
      }
      setPerson(nextPerson);
      const next = formFrom(nextPerson);
      setForm(next);
      setSnapshot(next);
      setSameAsResidential(permanentMatchesResidential(next));
      setEditing(false);
      setRevealedFields(new Set());
      showSuccess(body.message);
    } finally {
      setSaving(false);
    }
  }, showError);

  useEffect(() => {
    if (!sameAsResidential) return;
    setForm((current) => {
      const copied = copyResidentialToPermanent(current);
      const unchanged =
        copied.permanentAddressLine1 === current.permanentAddressLine1 &&
        copied.permanentAddressLine2 === current.permanentAddressLine2 &&
        copied.permanentCity === current.permanentCity &&
        copied.permanentState === current.permanentState &&
        copied.permanentPostalCode === current.permanentPostalCode &&
        copied.permanentCountry === current.permanentCountry;
      return unchanged ? current : copied;
    });
  }, [
    sameAsResidential,
    form.addressLine1,
    form.addressLine2,
    form.city,
    form.state,
    form.postalCode,
    form.country,
  ]);

  const onCancel = () => {
    setForm({ ...snapshot });
    setSameAsResidential(permanentMatchesResidential(snapshot));
    setEditing(false);
    setRevealedFields(new Set());
    setConfirmClose(false);
  };

  const dirty = editing && JSON.stringify(form) !== JSON.stringify(snapshot);

  const requestClose = () => {
    if (!onClose) {
      return;
    }
    if (dirty) {
      setConfirmClose(true);
      return;
    }
    onClose();
  };

  if (!person) {
    return <LoadingMark label={pending ? "Loading invite" : "Loading person"} />;
  }

  const canManageInvite = permissions.includes("people.invite") || canEdit;

  const onResendInvite = async () => {
    if (!inviteId) return;
    setInviteBusy(true);
    try {
      const body = await api<{ success: true; message: string; data: PersonRecord }>(
        `/api/org/employees/invites/${inviteId}/resend`,
        {
          method: "POST",
          body: JSON.stringify({ email: form.email }),
        },
      );
      setPerson(body.data);
      showSuccess(body.message);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not resend the invitation.");
    } finally {
      setInviteBusy(false);
    }
  };

  const onCancelInvite = async () => {
    if (!inviteId) return;
    setInviteBusy(true);
    try {
      const body = await api<{ success: true; message: string }>(
        `/api/org/employees/invites/${inviteId}`,
        { method: "DELETE" },
      );
      showSuccess(body.message);
      setConfirmCancelInvite(false);
      onClose?.();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not cancel the invitation.");
    } finally {
      setInviteBusy(false);
    }
  };

  const locked = !canEdit || !editing;
  const displayName =
    personDisplayName(
      person.firstName,
      person.lastName,
      readUser()?.memberships?.[0]?.organization.name,
      person.email,
    ) || person.email;
  const isAdmin = person.roleSlug === "org_admin";
  const titleOptions = (options?.designations ?? []).filter(
    (row) => !form.departmentId || !row.departmentId || row.departmentId === form.departmentId,
  );
  const selectedTitle = options?.designations.find((row) => row.id === form.designationId);
  if (selectedTitle && !titleOptions.some((row) => row.id === selectedTitle.id)) {
    titleOptions.unshift(selectedTitle);
  }

  const isOffboarding = person.employmentStatus === "offboarding";
  const isOffboarded =
    person.employmentStatus === "offboarded" || person.employmentStatus === "deactivated";
  const isActive = person.employmentStatus === "active";

  const completionSections = employeeCompletionSections(person).filter(
    (section) => section.label !== "Bank Details",
  );
  const completedSectionCount = completionSections.filter((section) => section.complete).length;
  const completionPercent = employeeCompletionPercent(person);
  const remainingCount = completionSections.length - completedSectionCount;

  return (
    <div className="org-stack employee-view-page">
      <div className="employee-view-topbar">
        {onClose ? (
          <button type="button" className="employee-view-back" onClick={requestClose}>
            <ArrowLeft size={14} aria-hidden /> Back
          </button>
        ) : (
          <Link className="employee-view-back" to={peoplePath}>
            <ArrowLeft size={14} aria-hidden /> Back
          </Link>
        )}
      </div>

      <div className="employee-hero-card">
        <div className="employee-hero-left">
          <div className="employee-avatar-wrapper">
            <PersonAvatar
              firstName={person.firstName}
              lastName={person.lastName}
              email={person.email}
              avatarUrl={person.avatarUrl}
              size="lg"
            />
            {isActive ? (
              <span className="employee-avatar-dot" title="Active" aria-label="Active" />
            ) : null}
          </div>
          <div className="employee-hero-identity">
            <div className="employee-hero-name-row">
              <h1 className="employee-hero-name" title={displayName}>
                {displayName}
              </h1>
              <span
                className={`employee-status-badge ${
                  isActive
                    ? "is-active"
                    : isOffboarding
                      ? "is-progress"
                      : isOffboarded
                        ? "is-offboarded"
                        : "is-neutral"
                }`}
              >
                {isActive
                  ? "Active"
                  : isOffboarding
                    ? "Offboarding"
                    : isOffboarded
                      ? "Offboarded"
                      : person.employmentStatus || "Active"}
              </span>
            </div>
            <p className="employee-hero-job-title">
              {person.designation?.name || person.roleName || "No job title"}
            </p>
            <div className="employee-preview-bar">
              <div className="preview-bar-cell">
                <span className="preview-bar-label">Employee ID</span>
                <span className="preview-bar-val">{person.employeeNumber || "Not provided"}</span>
              </div>
              <div className="preview-bar-divider" />
              <div className="preview-bar-cell">
                <span className="preview-bar-label">Department</span>
                <span className="preview-bar-val">{person.department?.name || "Not provided"}</span>
              </div>
              <div className="preview-bar-divider" />
              <div className="preview-bar-cell">
                <span className="preview-bar-label">Work Location</span>
                <span className="preview-bar-val">{person.workLocation || "Not provided"}</span>
              </div>
              <div className="preview-bar-divider" />
              <div className="preview-bar-cell">
                <span className="preview-bar-label">Type</span>
                <span className="preview-bar-val">{person.employmentType || "Not provided"}</span>
              </div>
              <div className="preview-bar-divider" />
              <div className="preview-bar-cell">
                <span className="preview-bar-label">Reports to</span>
                <span className="preview-bar-val">{person.reportsTo?.name || "Not provided"}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="employee-hero-right">
          <div
            className="employee-progress-ring-box"
            style={{
              background: `conic-gradient(var(--primary, #0ea5e9) ${completionPercent * 3.6}deg, color-mix(in srgb, var(--line) 75%, transparent) 0deg)`,
            }}
          >
            <div className="employee-progress-ring-inner">
              <span className="ring-percent">{completionPercent}%</span>
              <span className="ring-sub">DONE</span>
            </div>
          </div>
          <div className="employee-progress-text-block">
            <div className="progress-header-line">
              <strong>Profile completion</strong>
              {remainingCount > 0 ? (
                <span className="progress-left-pill">• {remainingCount} left</span>
              ) : (
                <span className="progress-done-pill">• Complete</span>
              )}
            </div>
            <div className="progress-count-sub">
              <strong>{completedSectionCount}</strong> of {completionSections.length} sections
              completed
            </div>
            <div className="progress-stepper" aria-hidden>
              {completionSections.map((sec, i) => (
                <span
                  key={i}
                  className={`progress-step-pill${sec.complete ? " is-filled" : ""}`}
                  title={`${sec.label}: ${sec.complete ? "Completed" : "Pending"}`}
                />
              ))}
            </div>
            <p className="progress-footnote">
              {completionPercent < 100
                ? "Complete your profile to finish onboarding."
                : "All profile sections complete."}
            </p>
          </div>
          <div className="employee-hero-actions">
            {pending && canManageInvite ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={inviteBusy || !form.email}
                  onClick={() => void onResendInvite()}
                >
                  {inviteBusy ? "Sending…" : "Resend invitation"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={inviteBusy}
                  onClick={() => setConfirmCancelInvite(true)}
                >
                  Cancel invitation
                </Button>
              </>
            ) : null}
            {canEdit && !editing ? (
              <Button type="button" onClick={() => setEditing(true)}>
                Edit
              </Button>
            ) : null}
            {onClose ? (
              <button
                type="button"
                className="workspace-icon-btn profile-modal-close"
                aria-label="Close"
                onClick={requestClose}
              >
                <X size={18} strokeWidth={2.2} aria-hidden />
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <form className={editing ? "is-editing" : "is-readonly"} onSubmit={onSave}>
        <SettingsFold
          title="Job Details"
          icon={<Briefcase size={17} />}
          defaultOpen={true}
          actions={
            canEdit && !editing ? (
              <Button type="button" variant="ghost" onClick={() => setEditing(true)}>
                Edit
              </Button>
            ) : null
          }
        >
          {editing ? (
            <div className="employee-edit-grid">
              <label>
                <FieldLabel required>First name</FieldLabel>
                <input
                  value={form.firstName}
                  onChange={(e) => set("firstName", e.target.value)}
                  disabled={locked}
                  required
                />
              </label>
              <label>
                <FieldLabel>Last name</FieldLabel>
                <input
                  value={form.lastName}
                  onChange={(e) => set("lastName", e.target.value)}
                  disabled={locked}
                />
              </label>
              <label>
                <FieldLabel required>Employee ID</FieldLabel>
                <input
                  value={form.employeeNumber}
                  onChange={(e) => set("employeeNumber", e.target.value)}
                  disabled={locked}
                  placeholder="EMP-0001"
                  required
                />
              </label>
              <label>
                <FieldLabel required={pending}>Work email</FieldLabel>
                <input
                  type="email"
                  value={pending ? form.email : person.email}
                  onChange={(e) => set("email", e.target.value)}
                  disabled={locked || !pending}
                  required={pending}
                />
              </label>
              <label>
                <FieldLabel required={pending && !isAdmin}>Job type</FieldLabel>
                <Select
                  value={form.designationId}
                  onChange={(nextRoleId) => {
                    const role = options?.designations.find((row) => row.id === nextRoleId);
                    setForm((prev) => ({
                      ...prev,
                      designationId: nextRoleId,
                      departmentId: role?.departmentId || prev.departmentId,
                    }));
                  }}
                  disabled={locked}
                  required={pending && !isAdmin}
                  placeholder={pending ? "Select job type" : "Unassigned"}
                  options={[
                    { value: "", label: pending ? "Select job type" : "Unassigned" },
                    ...titleOptions.map((row) => ({
                      value: row.id,
                      label: row.department?.name
                        ? `${row.name} · ${row.department.name}`
                        : row.name,
                    })),
                  ]}
                />
              </label>
              <label>
                <FieldLabel required={pending}>Department</FieldLabel>
                <Select
                  value={form.departmentId}
                  onChange={(departmentId) => {
                    const current = options?.designations.find(
                      (row) => row.id === form.designationId,
                    );
                    const keep = !current?.departmentId || current.departmentId === departmentId;
                    setForm((prev) => ({
                      ...prev,
                      departmentId,
                      designationId: keep ? prev.designationId : "",
                    }));
                  }}
                  disabled={locked}
                  required={pending}
                  placeholder={pending ? "Select department" : "Unassigned"}
                  options={[
                    { value: "", label: pending ? "Select department" : "Unassigned" },
                    ...(options?.departments || []).map((row) => ({
                      value: row.id,
                      label: row.name,
                    })),
                  ]}
                />
              </label>
              {pending ? null : (
                <>
                  <SensitiveField
                    fieldKey="phone"
                    label="Contact number"
                    value={form.phone}
                    masked={fieldIsMasked(masked, "phone")}
                    userId={person.id}
                    canReveal={canReveal}
                    revealRequiresReason={fieldRequiresRevealReason(reasonFields, "phone")}
                    disabled={locked}
                    onRevealed={(value) => {
                      markRevealed("phone");
                      set("phone", value);
                    }}
                  >
                    {(current, editable) => (
                      <PhoneDialField
                        value={current}
                        onChange={(next) => set("phone", next)}
                        suggestedDial={dialCodeForCountry(countries, form.country)}
                        disabled={!editable}
                      />
                    )}
                  </SensitiveField>
                  <SensitiveField
                    fieldKey="salaryGrade"
                    label="Level"
                    value={
                      person.salaryGrade?.name ||
                      options?.salaryGrades?.find((row) => row.id === form.salaryGradeId)?.name ||
                      "—"
                    }
                    masked={fieldIsMasked(masked, "salaryGrade")}
                    userId={person.id}
                    canReveal={canReveal}
                    revealRequiresReason={fieldRequiresRevealReason(reasonFields, "salaryGrade")}
                    disabled={locked}
                    onRevealed={(_value, extra) => {
                      markRevealed("salaryGrade");
                      if (extra?.salaryGradeId) {
                        set("salaryGradeId", extra.salaryGradeId);
                      }
                    }}
                  >
                    {(current, editable) =>
                      editable ? (
                        <Select
                          value={form.salaryGradeId}
                          onChange={(next) => set("salaryGradeId", next)}
                          placeholder="Unassigned"
                          options={[
                            { value: "", label: "Unassigned" },
                            ...(options?.salaryGrades || []).map((row) => ({
                              value: row.id,
                              label: row.code ? `${row.name} (${row.code})` : row.name,
                            })),
                          ]}
                        />
                      ) : (
                        <input value={current} disabled readOnly />
                      )
                    }
                  </SensitiveField>
                  <label>
                    Shift
                    <Select
                      value={form.shiftTypeId}
                      onChange={(next) => set("shiftTypeId", next)}
                      placeholder="Unassigned"
                      disabled={locked}
                      options={[
                        { value: "", label: "Standard / Default shift" },
                        ...(options?.shiftTypes || []).map((s) => ({
                          value: s.id,
                          label: `${s.name} (${s.startTime} - ${s.endTime})`,
                        })),
                      ]}
                    />
                  </label>
                  {canAssignLegalEntity && !pending ? (
                    <label>
                      Legal entity
                      <Select
                        value={form.legalEntityId}
                        onChange={(next) => set("legalEntityId", next)}
                        disabled={locked}
                        placeholder="Not assigned"
                        options={[
                          { value: "", label: "Not assigned" },
                          ...(options?.legalEntities || []).map((row) => ({
                            value: row.id,
                            label: `${row.name} (${row.country})`,
                          })),
                        ]}
                      />
                    </label>
                  ) : null}
                  <label>
                    Employment type
                    <Select
                      value={form.employmentType}
                      onChange={(next) => set("employmentType", next)}
                      disabled={locked}
                      placeholder="Not set"
                      options={[
                        { value: "", label: "Not set" },
                        ...(options?.employeeTypes
                          ?.filter((t) => {
                            const lower = t.name.trim().toLowerCase();
                            return lower !== "user" && lower !== "employee";
                          })
                          .map((t) => ({
                            value: t.name,
                            label: t.name,
                          })) ?? []),
                      ]}
                    />
                  </label>
                  <label>
                    Status
                    <Select
                      value={form.employmentStatus}
                      onChange={(next) => set("employmentStatus", next)}
                      disabled={locked}
                      options={[
                        { value: "active", label: "Active" },
                        { value: "on_leave", label: "On leave" },
                      ]}
                    />
                  </label>
                  <label>
                    Reporting Manager
                    <Select
                      value={form.reportsToMembershipId}
                      onChange={(next) => set("reportsToMembershipId", next)}
                      disabled={!canEdit}
                      placeholder="No manager"
                      options={[
                        { value: "", label: "No manager" },
                        ...(options?.managers ?? [])
                          .filter((row) => row.userId !== person.id)
                          .map((row) => ({
                            value: row.membershipId,
                            label: row.employeeNumber
                              ? `${row.name} · ${row.employeeNumber}`
                              : row.name,
                          })),
                        ...(snapshot.reportsToMembershipId &&
                        person.reportsTo &&
                        !options?.managers?.some(
                          (row) => row.membershipId === snapshot.reportsToMembershipId,
                        )
                          ? [
                              {
                                value: snapshot.reportsToMembershipId,
                                label: person.reportsTo.name,
                              },
                            ]
                          : []),
                      ]}
                    />
                  </label>
                  <label>
                    Join date
                    <input
                      type="date"
                      value={form.joinedOn}
                      onChange={(e) => set("joinedOn", e.target.value)}
                      disabled={locked}
                    />
                  </label>
                  <label>
                    Work location
                    <input
                      value={form.workLocation}
                      onChange={(e) => set("workLocation", e.target.value)}
                      disabled={locked}
                    />
                  </label>
                </>
              )}
            </div>
          ) : (
            <div className="employee-read-grid">
              <ReadField label="First name" value={person.firstName} />
              <ReadField label="Last name" value={person.lastName} />
              <ReadField label="Employee ID" value={person.employeeNumber} />
              <ReadField label="Work email" value={person.email} />
              <ReadField
                label="Job title"
                value={person.designation?.name || person.roleName || "Unassigned"}
              />
              <ReadField
                label="Department"
                value={
                  person.department?.name ||
                  options?.departments?.find((d) => d.id === form.departmentId)?.name ||
                  "Unassigned"
                }
              />
              <ReadField label="Phone">
                <SensitiveField
                  fieldKey="phone"
                  label="Contact number"
                  value={form.phone}
                  masked={fieldIsMasked(masked, "phone")}
                  userId={person.id}
                  canReveal={canReveal}
                  revealRequiresReason={fieldRequiresRevealReason(reasonFields, "phone")}
                  disabled
                  compact
                  onRevealed={(value) => {
                    markRevealed("phone");
                    set("phone", value);
                  }}
                />
              </ReadField>
              <ReadField label="Level / Grade">
                <SensitiveField
                  fieldKey="salaryGrade"
                  label="Level"
                  value={
                    person.salaryGrade?.name ||
                    options?.salaryGrades?.find((row) => row.id === form.salaryGradeId)?.name ||
                    "—"
                  }
                  masked={fieldIsMasked(masked, "salaryGrade")}
                  userId={person.id}
                  canReveal={canReveal}
                  revealRequiresReason={fieldRequiresRevealReason(reasonFields, "salaryGrade")}
                  disabled
                  compact
                  onRevealed={(_value, extra) => {
                    markRevealed("salaryGrade");
                    if (extra?.salaryGradeId) {
                      set("salaryGradeId", extra.salaryGradeId);
                    }
                  }}
                />
              </ReadField>
              <ReadField
                label="Shift"
                value={
                  person.shift?.name
                    ? `${person.shift.name} (${person.shift.startTime} - ${person.shift.endTime})`
                    : options?.shiftTypes?.find((s) => s.id === form.shiftTypeId)
                      ? `${options.shiftTypes.find((s) => s.id === form.shiftTypeId)!.name} (${options.shiftTypes.find((s) => s.id === form.shiftTypeId)!.startTime} - ${options.shiftTypes.find((s) => s.id === form.shiftTypeId)!.endTime})`
                      : "Standard / Default shift"
                }
              />
              {canAssignLegalEntity ? (
                <ReadField
                  label="Legal entity"
                  value={
                    person.currentLegalEntity?.legalEntity.name ||
                    options?.legalEntities?.find((e) => e.id === form.legalEntityId)?.name ||
                    person.company?.name
                  }
                />
              ) : null}
              <ReadField label="Employment type" value={person.employmentType} />
              <ReadField label="Status" value={person.employmentStatus} />
              <ReadField label="Joining date" value={displayDate(person.joinedOn)} />
              <ReadField label="Reporting manager" value={person.reportsTo?.name} />
              <ReadField label="Work location" value={person.workLocation} />
              {person.lastWorkingDay ? (
                <ReadField label="Last working day" value={displayDate(person.lastWorkingDay)} />
              ) : null}
              {person.offboardNote ? (
                <ReadField label="Offboard note" value={person.offboardNote} />
              ) : null}
            </div>
          )}
        </SettingsFold>

        {!pending ? (
          <>
            <SettingsFold
              title="Personal details"
              icon={<User size={17} />}
              openWhen={editing}
              actions={
                canEdit && !editing ? (
                  <Button type="button" variant="ghost" onClick={() => setEditing(true)}>
                    Edit
                  </Button>
                ) : null
              }
            >
              {editing ? (
                <>
                  <div className="employee-edit-grid">
                    <SensitiveField
                      fieldKey="profile.dateOfBirth"
                      label="Date of birth"
                      value={form.dateOfBirth}
                      masked={fieldIsMasked(masked, "profile.dateOfBirth")}
                      userId={person.id}
                      canReveal={canReveal}
                      revealRequiresReason={fieldRequiresRevealReason(
                        reasonFields,
                        "profile.dateOfBirth",
                      )}
                      disabled={locked}
                      onRevealed={(value) => {
                        markRevealed("profile.dateOfBirth");
                        set("dateOfBirth", dateInputValue(value) || value);
                      }}
                    >
                      {(current, editable) => (
                        <input
                          type={editable ? "date" : "text"}
                          value={current}
                          onChange={(e) => set("dateOfBirth", e.target.value)}
                          disabled={!editable}
                        />
                      )}
                    </SensitiveField>
                    <label>
                      Gender
                      <Select
                        value={form.gender}
                        onChange={(next) => set("gender", next)}
                        disabled={locked}
                        placeholder="Not set"
                        options={[
                          { value: "", label: "Not set" },
                          ...GENDER_OPTIONS.filter((row) => row.value),
                        ]}
                      />
                    </label>
                    <label>
                      Nationality
                      <input
                        value={form.nationality}
                        onChange={(e) => set("nationality", e.target.value)}
                        disabled={locked}
                      />
                    </label>
                    <label>
                      Marital status
                      <Select
                        value={form.maritalStatus}
                        onChange={(next) => set("maritalStatus", next)}
                        disabled={locked}
                        placeholder="Not set"
                        options={[
                          { value: "", label: "Not set" },
                          { value: "single", label: "Single" },
                          { value: "married", label: "Married" },
                          { value: "other", label: "Other" },
                        ]}
                      />
                    </label>
                    <SensitiveField
                      fieldKey="profile.personalEmail"
                      label="Personal email"
                      value={form.personalEmail}
                      masked={fieldIsMasked(masked, "profile.personalEmail")}
                      userId={person.id}
                      canReveal={canReveal}
                      revealRequiresReason={fieldRequiresRevealReason(
                        reasonFields,
                        "profile.personalEmail",
                      )}
                      disabled={locked}
                      onRevealed={(value) => {
                        markRevealed("profile.personalEmail");
                        set("personalEmail", value);
                      }}
                    >
                      {(current, editable) => (
                        <input
                          type="email"
                          value={current}
                          onChange={(e) => set("personalEmail", e.target.value)}
                          disabled={!editable}
                        />
                      )}
                    </SensitiveField>
                    <label>
                      Blood group
                      <input
                        value={form.bloodGroup}
                        onChange={(e) => set("bloodGroup", e.target.value)}
                        disabled={locked}
                      />
                    </label>
                  </div>

                  <SettingsFold
                    title="Residential Address"
                    icon={<MapPin size={16} />}
                    openWhen={editing}
                    nested
                  >
                    <div className="employee-edit-grid">
                      <SensitiveField
                        fieldKey="profile.addressLine1"
                        label="Address line 1"
                        value={form.addressLine1}
                        masked={fieldIsMasked(masked, "profile.addressLine1")}
                        userId={person.id}
                        canReveal={canReveal}
                        revealRequiresReason={fieldRequiresRevealReason(
                          reasonFields,
                          "profile.addressLine1",
                        )}
                        disabled={locked}
                        onRevealed={(value) => {
                          markRevealed("profile.addressLine1");
                          set("addressLine1", value);
                        }}
                      >
                        {(current, editable) => (
                          <input
                            value={current}
                            onChange={(e) => set("addressLine1", e.target.value)}
                            disabled={!editable}
                          />
                        )}
                      </SensitiveField>
                      <SensitiveField
                        fieldKey="profile.addressLine2"
                        label="Address line 2"
                        value={form.addressLine2}
                        masked={fieldIsMasked(masked, "profile.addressLine2")}
                        userId={person.id}
                        canReveal={canReveal}
                        disabled={locked}
                        onRevealed={(value) => {
                          markRevealed("profile.addressLine2");
                          set("addressLine2", value);
                        }}
                      >
                        {(current, editable) => (
                          <input
                            value={current}
                            onChange={(e) => set("addressLine2", e.target.value)}
                            disabled={!editable}
                          />
                        )}
                      </SensitiveField>
                      <label>
                        City
                        <input
                          value={form.city}
                          onChange={(e) => set("city", e.target.value)}
                          disabled={locked}
                        />
                      </label>
                      <label>
                        State
                        <input
                          value={form.state}
                          onChange={(e) => set("state", e.target.value)}
                          disabled={locked}
                        />
                      </label>
                      <SensitiveField
                        fieldKey="profile.postalCode"
                        label="Postal code"
                        value={form.postalCode}
                        masked={fieldIsMasked(masked, "profile.postalCode")}
                        userId={person.id}
                        canReveal={canReveal}
                        disabled={locked}
                        onRevealed={(value) => {
                          markRevealed("profile.postalCode");
                          set("postalCode", value);
                        }}
                      >
                        {(current, editable) => (
                          <input
                            value={current}
                            onChange={(e) => set("postalCode", e.target.value)}
                            disabled={!editable}
                          />
                        )}
                      </SensitiveField>
                      <label>
                        Country
                        <CountrySelect
                          value={form.country}
                          onChange={onCountryChange}
                          disabled={locked}
                        />
                      </label>
                    </div>
                  </SettingsFold>

                  <SettingsFold
                    title="Permanent Address"
                    icon={<Building2 size={16} />}
                    openWhen={editing}
                    nested
                    actions={
                      <label className="address-same-as">
                        <input
                          type="checkbox"
                          checked={sameAsResidential}
                          disabled={locked}
                          onChange={(event) => {
                            const checked = event.target.checked;
                            setSameAsResidential(checked);
                            if (checked) setForm((current) => copyResidentialToPermanent(current));
                          }}
                        />
                        <span>Same as residential address</span>
                      </label>
                    }
                  >
                    <div className="employee-edit-grid">
                      <label>
                        Address line 1
                        <input
                          value={form.permanentAddressLine1}
                          onChange={(e) => set("permanentAddressLine1", e.target.value)}
                          disabled={locked || sameAsResidential}
                        />
                      </label>
                      <label>
                        Address line 2
                        <input
                          value={form.permanentAddressLine2}
                          onChange={(e) => set("permanentAddressLine2", e.target.value)}
                          disabled={locked || sameAsResidential}
                        />
                      </label>
                      <label>
                        City
                        <input
                          value={form.permanentCity}
                          onChange={(e) => set("permanentCity", e.target.value)}
                          disabled={locked || sameAsResidential}
                        />
                      </label>
                      <label>
                        State
                        <input
                          value={form.permanentState}
                          onChange={(e) => set("permanentState", e.target.value)}
                          disabled={locked || sameAsResidential}
                        />
                      </label>
                      <label>
                        Postal code
                        <input
                          value={form.permanentPostalCode}
                          onChange={(e) => set("permanentPostalCode", e.target.value)}
                          disabled={locked || sameAsResidential}
                        />
                      </label>
                      <label>
                        Country
                        <CountrySelect
                          value={form.permanentCountry}
                          onChange={(next) => set("permanentCountry", next)}
                          disabled={locked || sameAsResidential}
                        />
                      </label>
                    </div>
                  </SettingsFold>

                  <SettingsFold
                    title="Emergency Contact"
                    icon={<PhoneCall size={16} />}
                    openWhen={editing}
                    nested
                  >
                    <div className="employee-edit-grid">
                      <SensitiveField
                        fieldKey="profile.emergencyContactName"
                        label="Name"
                        value={form.emergencyContactName}
                        masked={fieldIsMasked(masked, "profile.emergencyContactName")}
                        userId={person.id}
                        canReveal={canReveal}
                        disabled={locked}
                        onRevealed={(value) => {
                          markRevealed("profile.emergencyContactName");
                          set("emergencyContactName", value);
                        }}
                      >
                        {(current, editable) => (
                          <input
                            value={current}
                            onChange={(e) => set("emergencyContactName", e.target.value)}
                            disabled={!editable}
                          />
                        )}
                      </SensitiveField>
                      <label>
                        Relationship
                        <input
                          value={form.emergencyContactRelation}
                          onChange={(e) => set("emergencyContactRelation", e.target.value)}
                          disabled={locked}
                        />
                      </label>
                      <SensitiveField
                        fieldKey="profile.emergencyContactPhone"
                        label="Mobile number"
                        value={form.emergencyContactPhone}
                        masked={fieldIsMasked(masked, "profile.emergencyContactPhone")}
                        userId={person.id}
                        canReveal={canReveal}
                        disabled={locked}
                        onRevealed={(value) => {
                          markRevealed("profile.emergencyContactPhone");
                          set("emergencyContactPhone", value);
                        }}
                      >
                        {(current, editable) => (
                          <PhoneDialField
                            value={current}
                            onChange={(next) => set("emergencyContactPhone", next)}
                            suggestedDial={dialCodeForCountry(countries, form.country)}
                            disabled={!editable}
                          />
                        )}
                      </SensitiveField>
                    </div>
                  </SettingsFold>
                </>
              ) : (
                <>
                  <div className="employee-read-grid">
                    <ReadField label="Date of birth">
                      <SensitiveField
                        fieldKey="profile.dateOfBirth"
                        label="Date of birth"
                        value={form.dateOfBirth}
                        masked={fieldIsMasked(masked, "profile.dateOfBirth")}
                        userId={person.id}
                        canReveal={canReveal}
                        revealRequiresReason={fieldRequiresRevealReason(
                          reasonFields,
                          "profile.dateOfBirth",
                        )}
                        disabled
                        compact
                        onRevealed={(value) => {
                          markRevealed("profile.dateOfBirth");
                          set("dateOfBirth", dateInputValue(value) || value);
                        }}
                      />
                    </ReadField>
                    <ReadField
                      label="Gender"
                      value={
                        GENDER_OPTIONS.find((r) => r.value === form.gender)?.label || form.gender
                      }
                    />
                    <ReadField label="Nationality" value={form.nationality} />
                    <ReadField
                      label="Marital status"
                      value={
                        form.maritalStatus
                          ? form.maritalStatus.charAt(0).toUpperCase() + form.maritalStatus.slice(1)
                          : "—"
                      }
                    />
                    <ReadField label="Personal email">
                      <SensitiveField
                        fieldKey="profile.personalEmail"
                        label="Personal email"
                        value={form.personalEmail}
                        masked={fieldIsMasked(masked, "profile.personalEmail")}
                        userId={person.id}
                        canReveal={canReveal}
                        revealRequiresReason={fieldRequiresRevealReason(
                          reasonFields,
                          "profile.personalEmail",
                        )}
                        disabled
                        compact
                        onRevealed={(value) => {
                          markRevealed("profile.personalEmail");
                          set("personalEmail", value);
                        }}
                      />
                    </ReadField>
                    <ReadField label="Blood group" value={form.bloodGroup} />
                    <ReadField label="Preferred name" value={form.preferredName} />
                    <ReadField label="Alternate phone" value={form.alternatePhone} />
                  </div>

                  <SettingsFold title="Residential Address" icon={<MapPin size={16} />} nested>
                    <div className="employee-read-grid">
                      <ReadField label="Address line 1">
                        <SensitiveField
                          fieldKey="profile.addressLine1"
                          label="Address line 1"
                          value={form.addressLine1}
                          masked={fieldIsMasked(masked, "profile.addressLine1")}
                          userId={person.id}
                          canReveal={canReveal}
                          revealRequiresReason={fieldRequiresRevealReason(
                            reasonFields,
                            "profile.addressLine1",
                          )}
                          disabled
                          compact
                          onRevealed={(value) => {
                            markRevealed("profile.addressLine1");
                            set("addressLine1", value);
                          }}
                        />
                      </ReadField>
                      <ReadField label="Address line 2">
                        <SensitiveField
                          fieldKey="profile.addressLine2"
                          label="Address line 2"
                          value={form.addressLine2}
                          masked={fieldIsMasked(masked, "profile.addressLine2")}
                          userId={person.id}
                          canReveal={canReveal}
                          disabled
                          compact
                          onRevealed={(value) => {
                            markRevealed("profile.addressLine2");
                            set("addressLine2", value);
                          }}
                        />
                      </ReadField>
                      <ReadField label="City" value={form.city} />
                      <ReadField label="State" value={form.state} />
                      <ReadField label="Postal code">
                        <SensitiveField
                          fieldKey="profile.postalCode"
                          label="Postal code"
                          value={form.postalCode}
                          masked={fieldIsMasked(masked, "profile.postalCode")}
                          userId={person.id}
                          canReveal={canReveal}
                          disabled
                          compact
                          onRevealed={(value) => {
                            markRevealed("profile.postalCode");
                            set("postalCode", value);
                          }}
                        />
                      </ReadField>
                      <ReadField label="Country" value={form.country} />
                    </div>
                  </SettingsFold>

                  <SettingsFold title="Permanent Address" icon={<Building2 size={16} />} nested>
                    <div className="employee-read-grid">
                      <ReadField label="Address line 1" value={form.permanentAddressLine1} />
                      <ReadField label="Address line 2" value={form.permanentAddressLine2} />
                      <ReadField label="City" value={form.permanentCity} />
                      <ReadField label="State" value={form.permanentState} />
                      <ReadField label="Postal code" value={form.permanentPostalCode} />
                      <ReadField label="Country" value={form.permanentCountry} />
                    </div>
                  </SettingsFold>

                  <SettingsFold title="Emergency Contact" icon={<PhoneCall size={16} />} nested>
                    <div className="employee-read-grid">
                      <ReadField label="Name">
                        <SensitiveField
                          fieldKey="profile.emergencyContactName"
                          label="Name"
                          value={form.emergencyContactName}
                          masked={fieldIsMasked(masked, "profile.emergencyContactName")}
                          userId={person.id}
                          canReveal={canReveal}
                          disabled
                          compact
                          onRevealed={(value) => {
                            markRevealed("profile.emergencyContactName");
                            set("emergencyContactName", value);
                          }}
                        />
                      </ReadField>
                      <ReadField label="Relationship" value={form.emergencyContactRelation} />
                      <ReadField label="Mobile number">
                        <SensitiveField
                          fieldKey="profile.emergencyContactPhone"
                          label="Mobile number"
                          value={form.emergencyContactPhone}
                          masked={fieldIsMasked(masked, "profile.emergencyContactPhone")}
                          userId={person.id}
                          canReveal={canReveal}
                          disabled
                          compact
                          onRevealed={(value) => {
                            markRevealed("profile.emergencyContactPhone");
                            set("emergencyContactPhone", value);
                          }}
                        />
                      </ReadField>
                    </div>
                  </SettingsFold>
                </>
              )}
            </SettingsFold>

            <SettingsFold
              title="Identity"
              icon={<ShieldCheck size={17} />}
              openWhen={editing}
              actions={
                canEdit && !editing ? (
                  <Button type="button" variant="ghost" onClick={() => setEditing(true)}>
                    Edit
                  </Button>
                ) : null
              }
            >
              {editing ? (
                <div className="employee-edit-grid">
                  <label>
                    Document type
                    <Select
                      value={form.identityDocumentType}
                      onChange={(next) => set("identityDocumentType", next)}
                      disabled={locked}
                      placeholder="Select document"
                      options={IDENTITY_DOCUMENT_OPTIONS}
                    />
                  </label>
                  <SensitiveField
                    fieldKey="profile.governmentId"
                    label="Document number"
                    value={form.governmentId}
                    masked={fieldIsMasked(masked, "profile.governmentId")}
                    userId={person.id}
                    canReveal={canReveal}
                    revealRequiresReason={fieldRequiresRevealReason(
                      reasonFields,
                      "profile.governmentId",
                    )}
                    disabled={locked}
                    onRevealed={(value) => {
                      markRevealed("profile.governmentId");
                      set("governmentId", value);
                    }}
                  >
                    {(current, editable) => (
                      <input
                        value={current}
                        onChange={(e) => set("governmentId", e.target.value)}
                        disabled={!editable}
                      />
                    )}
                  </SensitiveField>
                  <label>
                    Issuing country
                    <CountrySelect
                      value={form.identityIssuingCountry}
                      onChange={(next) => set("identityIssuingCountry", next)}
                      disabled={locked}
                    />
                  </label>
                  <label>
                    <FieldLabel
                      required={
                        editing && identityExpiryRule(form.identityDocumentType) === "required"
                      }
                    >
                      Expiry date
                    </FieldLabel>
                    <input
                      type="date"
                      value={
                        identityExpiryRule(form.identityDocumentType) === "none"
                          ? ""
                          : form.identityExpiresOn
                      }
                      onChange={(e) => set("identityExpiresOn", e.target.value)}
                      disabled={locked || identityExpiryRule(form.identityDocumentType) === "none"}
                      required={
                        editing && identityExpiryRule(form.identityDocumentType) === "required"
                      }
                    />
                  </label>
                  <label>
                    Verification status
                    <Select
                      value={form.identityVerificationStatus}
                      onChange={(next) => set("identityVerificationStatus", next)}
                      disabled={locked}
                      placeholder="Select status"
                      options={VERIFICATION_STATUS_OPTIONS}
                    />
                  </label>
                </div>
              ) : (
                <div className="employee-read-grid">
                  <ReadField
                    label="Document type"
                    value={
                      IDENTITY_DOCUMENT_OPTIONS.find((r) => r.value === form.identityDocumentType)
                        ?.label || form.identityDocumentType
                    }
                  />
                  <ReadField label="Document number">
                    <SensitiveField
                      fieldKey="profile.governmentId"
                      label="Document number"
                      value={form.governmentId}
                      masked={fieldIsMasked(masked, "profile.governmentId")}
                      userId={person.id}
                      canReveal={canReveal}
                      revealRequiresReason={fieldRequiresRevealReason(
                        reasonFields,
                        "profile.governmentId",
                      )}
                      disabled
                      compact
                      onRevealed={(value) => {
                        markRevealed("profile.governmentId");
                        set("governmentId", value);
                      }}
                    />
                  </ReadField>
                  <ReadField label="Issuing country" value={form.identityIssuingCountry} />
                  <ReadField label="Expiry date" value={displayDate(form.identityExpiresOn)} />
                  <ReadField
                    label="Verification status"
                    value={
                      VERIFICATION_STATUS_OPTIONS.find(
                        (r) => r.value === form.identityVerificationStatus,
                      )?.label || form.identityVerificationStatus
                    }
                  />
                </div>
              )}
            </SettingsFold>

            <SettingsFold
              title="Bank details"
              icon={<Landmark size={17} />}
              openWhen={editing}
              actions={
                canEdit && !editing ? (
                  <Button type="button" variant="ghost" onClick={() => setEditing(true)}>
                    Edit
                  </Button>
                ) : null
              }
            >
              {editing ? (
                <div className="employee-edit-grid">
                  <label>
                    Account holder name
                    <input
                      value={form.bankAccountHolderName}
                      onChange={(e) => set("bankAccountHolderName", e.target.value)}
                      disabled={locked}
                    />
                  </label>
                  <label>
                    Bank name
                    <input
                      value={form.bankName}
                      onChange={(e) => set("bankName", e.target.value)}
                      disabled={locked}
                    />
                  </label>
                  <SensitiveField
                    fieldKey="profile.bankAccountNumber"
                    label="Account number"
                    value={form.bankAccountNumber}
                    masked={fieldIsMasked(masked, "profile.bankAccountNumber")}
                    userId={person.id}
                    canReveal={canReveal}
                    disabled={locked}
                    onRevealed={(value) => {
                      markRevealed("profile.bankAccountNumber");
                      set("bankAccountNumber", value);
                    }}
                  >
                    {(current, editable) => (
                      <input
                        value={current}
                        onChange={(e) => set("bankAccountNumber", e.target.value)}
                        disabled={!editable}
                      />
                    )}
                  </SensitiveField>
                  <SensitiveField
                    fieldKey="profile.bankCode"
                    label="IFSC / bank code"
                    value={form.bankCode}
                    masked={fieldIsMasked(masked, "profile.bankCode")}
                    userId={person.id}
                    canReveal={canReveal}
                    disabled={locked}
                    onRevealed={(value) => {
                      markRevealed("profile.bankCode");
                      set("bankCode", value);
                    }}
                  >
                    {(current, editable) => (
                      <input
                        value={current}
                        onChange={(e) => set("bankCode", e.target.value)}
                        disabled={!editable}
                      />
                    )}
                  </SensitiveField>
                  <label>
                    Branch
                    <input
                      value={form.bankBranch}
                      onChange={(e) => set("bankBranch", e.target.value)}
                      disabled={locked}
                    />
                  </label>
                  <label>
                    Account type
                    <Select
                      value={form.bankAccountType}
                      onChange={(next) => set("bankAccountType", next)}
                      disabled={locked}
                      options={BANK_ACCOUNT_TYPE_OPTIONS}
                    />
                  </label>
                  <label>
                    Verification status
                    <Select
                      value={form.bankVerificationStatus}
                      onChange={(next) => set("bankVerificationStatus", next)}
                      disabled={locked}
                      placeholder="Select status"
                      options={VERIFICATION_STATUS_OPTIONS}
                    />
                  </label>
                </div>
              ) : (
                <div className="employee-read-grid">
                  <ReadField label="Account holder name" value={form.bankAccountHolderName} />
                  <ReadField label="Bank name" value={form.bankName} />
                  <ReadField label="Account number">
                    <SensitiveField
                      fieldKey="profile.bankAccountNumber"
                      label="Account number"
                      value={form.bankAccountNumber}
                      masked={fieldIsMasked(masked, "profile.bankAccountNumber")}
                      userId={person.id}
                      canReveal={canReveal}
                      disabled
                      compact
                      onRevealed={(value) => {
                        markRevealed("profile.bankAccountNumber");
                        set("bankAccountNumber", value);
                      }}
                    />
                  </ReadField>
                  <ReadField label="IFSC / bank code">
                    <SensitiveField
                      fieldKey="profile.bankCode"
                      label="IFSC / bank code"
                      value={form.bankCode}
                      masked={fieldIsMasked(masked, "profile.bankCode")}
                      userId={person.id}
                      canReveal={canReveal}
                      disabled
                      compact
                      onRevealed={(value) => {
                        markRevealed("profile.bankCode");
                        set("bankCode", value);
                      }}
                    />
                  </ReadField>
                  <ReadField label="Branch" value={form.bankBranch} />
                  <ReadField
                    label="Account type"
                    value={
                      BANK_ACCOUNT_TYPE_OPTIONS.find((r) => r.value === form.bankAccountType)
                        ?.label || form.bankAccountType
                    }
                  />
                  <ReadField
                    label="Verification status"
                    value={
                      VERIFICATION_STATUS_OPTIONS.find(
                        (r) => r.value === form.bankVerificationStatus,
                      )?.label || form.bankVerificationStatus
                    }
                  />
                </div>
              )}
            </SettingsFold>

            <SettingsFold
              title="Statutory details"
              icon={<FileText size={17} />}
              openWhen={editing}
              actions={
                canEdit && !editing ? (
                  <Button type="button" variant="ghost" onClick={() => setEditing(true)}>
                    Edit
                  </Button>
                ) : null
              }
            >
              {editing ? (
                <div className="employee-edit-grid">
                  <SensitiveField
                    fieldKey="profile.taxIdentifier"
                    label="PAN"
                    value={form.taxIdentifier}
                    masked={fieldIsMasked(masked, "profile.taxIdentifier")}
                    userId={person.id}
                    canReveal={canReveal}
                    revealRequiresReason={fieldRequiresRevealReason(
                      reasonFields,
                      "profile.taxIdentifier",
                    )}
                    disabled={locked}
                    onRevealed={(value) => {
                      markRevealed("profile.taxIdentifier");
                      set("taxIdentifier", value);
                    }}
                  >
                    {(current, editable) => (
                      <input
                        value={current}
                        onChange={(e) => set("taxIdentifier", e.target.value)}
                        minLength={5}
                        disabled={!editable || locked}
                      />
                    )}
                  </SensitiveField>
                  <SensitiveField
                    fieldKey="profile.uan"
                    label="UAN"
                    value={form.uan}
                    masked={fieldIsMasked(masked, "profile.uan")}
                    userId={person.id}
                    canReveal={canReveal}
                    disabled={locked}
                    onRevealed={(value) => {
                      markRevealed("profile.uan");
                      set("uan", value);
                    }}
                  >
                    {(current, editable) => (
                      <input
                        value={current}
                        onChange={(e) => set("uan", e.target.value)}
                        disabled={!editable}
                      />
                    )}
                  </SensitiveField>
                  <SensitiveField
                    fieldKey="profile.pfNumber"
                    label="PF number"
                    value={form.pfNumber}
                    masked={fieldIsMasked(masked, "profile.pfNumber")}
                    userId={person.id}
                    canReveal={canReveal}
                    disabled={locked}
                    onRevealed={(value) => {
                      markRevealed("profile.pfNumber");
                      set("pfNumber", value);
                    }}
                  >
                    {(current, editable) => (
                      <input
                        value={current}
                        onChange={(e) => set("pfNumber", e.target.value)}
                        disabled={!editable}
                      />
                    )}
                  </SensitiveField>
                  <SensitiveField
                    fieldKey="profile.esicNumber"
                    label="ESIC number"
                    value={form.esicNumber}
                    masked={fieldIsMasked(masked, "profile.esicNumber")}
                    userId={person.id}
                    canReveal={canReveal}
                    disabled={locked}
                    onRevealed={(value) => {
                      markRevealed("profile.esicNumber");
                      set("esicNumber", value);
                    }}
                  >
                    {(current, editable) => (
                      <input
                        value={current}
                        onChange={(e) => set("esicNumber", e.target.value)}
                        disabled={!editable}
                      />
                    )}
                  </SensitiveField>
                </div>
              ) : (
                <div className="employee-read-grid">
                  <ReadField label="PAN / tax identifier">
                    <SensitiveField
                      fieldKey="profile.taxIdentifier"
                      label="PAN / tax identifier"
                      value={form.taxIdentifier}
                      masked={fieldIsMasked(masked, "profile.taxIdentifier")}
                      userId={person.id}
                      canReveal={canReveal}
                      revealRequiresReason={fieldRequiresRevealReason(
                        reasonFields,
                        "profile.taxIdentifier",
                      )}
                      disabled
                      compact
                      onRevealed={(value) => {
                        markRevealed("profile.taxIdentifier");
                        set("taxIdentifier", value);
                      }}
                    />
                  </ReadField>
                  <ReadField label="UAN">
                    <SensitiveField
                      fieldKey="profile.uan"
                      label="UAN"
                      value={form.uan}
                      masked={fieldIsMasked(masked, "profile.uan")}
                      userId={person.id}
                      canReveal={canReveal}
                      disabled
                      compact
                      onRevealed={(value) => {
                        markRevealed("profile.uan");
                        set("uan", value);
                      }}
                    />
                  </ReadField>
                  <ReadField label="PF number">
                    <SensitiveField
                      fieldKey="profile.pfNumber"
                      label="PF number"
                      value={form.pfNumber}
                      masked={fieldIsMasked(masked, "profile.pfNumber")}
                      userId={person.id}
                      canReveal={canReveal}
                      disabled
                      compact
                      onRevealed={(value) => {
                        markRevealed("profile.pfNumber");
                        set("pfNumber", value);
                      }}
                    />
                  </ReadField>
                  <ReadField label="ESIC number">
                    <SensitiveField
                      fieldKey="profile.esicNumber"
                      label="ESIC number"
                      value={form.esicNumber}
                      masked={fieldIsMasked(masked, "profile.esicNumber")}
                      userId={person.id}
                      canReveal={canReveal}
                      disabled
                      compact
                      onRevealed={(value) => {
                        markRevealed("profile.esicNumber");
                        set("esicNumber", value);
                      }}
                    />
                  </ReadField>
                </div>
              )}
            </SettingsFold>

            {sensitivityPolicies.some((row) => row.custom) ? (
              <SettingsFold
                title="Custom fields"
                icon={<SlidersHorizontal size={17} />}
                openWhen={editing}
                actions={
                  canEdit && !editing ? (
                    <Button type="button" variant="ghost" onClick={() => setEditing(true)}>
                      Edit
                    </Button>
                  ) : null
                }
              >
                {editing ? (
                  <div className="employee-edit-grid">
                    {sensitivityPolicies
                      .filter((row) => row.custom)
                      .map((row) => {
                        const formKey = `custom:${row.key.replace(/^custom\./, "")}`;
                        return (
                          <SensitiveField
                            key={row.key}
                            fieldKey={row.key}
                            label={row.label}
                            value={form[formKey] || ""}
                            masked={fieldIsMasked(masked, row.key)}
                            userId={person.id}
                            canReveal={canReveal}
                            revealRequiresReason={fieldRequiresRevealReason(reasonFields, row.key)}
                            disabled={locked}
                            onRevealed={(value) => {
                              markRevealed(row.key);
                              set(formKey, value);
                            }}
                          >
                            {(current, editable) => (
                              <input
                                value={current}
                                onChange={(e) => set(formKey, e.target.value)}
                                disabled={!editable}
                              />
                            )}
                          </SensitiveField>
                        );
                      })}
                  </div>
                ) : (
                  <div className="employee-read-grid">
                    {sensitivityPolicies
                      .filter((row) => row.custom)
                      .map((row) => {
                        const formKey = `custom:${row.key.replace(/^custom\./, "")}`;
                        return (
                          <ReadField key={row.key} label={row.label}>
                            <SensitiveField
                              fieldKey={row.key}
                              label={row.label}
                              value={form[formKey] || ""}
                              masked={fieldIsMasked(masked, row.key)}
                              userId={person.id}
                              canReveal={canReveal}
                              revealRequiresReason={fieldRequiresRevealReason(
                                reasonFields,
                                row.key,
                              )}
                              disabled
                              compact
                              onRevealed={(value) => {
                                markRevealed(row.key);
                                set(formKey, value);
                              }}
                            />
                          </ReadField>
                        );
                      })}
                  </div>
                )}
              </SettingsFold>
            ) : null}
          </>
        ) : null}

        {canEdit && editing ? (
          <div className="form-save-actions employee-form-actions">
            <button type="button" className="btn-discard" onClick={onCancel} disabled={saving}>
              Discard changes
            </button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Saving…" : pending ? "Save invite details" : "Save Details"}
            </Button>
          </div>
        ) : null}
      </form>

      {!pending && personId ? (
        <OrgEmployeeDocuments
          userId={personId}
          canEdit={canEdit}
          canUpload={canEdit || permissions.includes("documents.upload")}
          canDelete={canEdit || permissions.includes("documents.delete")}
        />
      ) : null}
      {!pending && personId ? (
        <OrgEmployeeOffboard
          person={person}
          canEdit={canEdit}
          onChanged={(next) => {
            setPerson(next);
            const nextForm = formFrom(next);
            setForm(nextForm);
            setSnapshot(nextForm);
            setSameAsResidential(permanentMatchesResidential(nextForm));
            setRevealedFields(new Set());
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirmCancelInvite}
        title="Cancel invitation?"
        description="This withdraws the pending invitation. You can onboard the person again with the correct email."
        confirmLabel="Cancel invitation"
        danger
        busy={inviteBusy}
        onClose={() => !inviteBusy && setConfirmCancelInvite(false)}
        onConfirm={() => void onCancelInvite()}
      />
      {confirmClose ? (
        <div className="guide-overlay" role="presentation">
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="employee-discard-title"
          >
            <div className="guide-modal-head">
              <h2 id="employee-discard-title">Unsaved changes</h2>
            </div>
            <p>You have unsaved employee changes. Are you sure you want to discard them?</p>
            <div className="form-save-actions">
              <Button type="button" onClick={() => setConfirmClose(false)}>
                Continue Editing
              </Button>
              <Button
                variant="ghost"
                type="button"
                onClick={() => {
                  onCancel();
                  onClose?.();
                }}
              >
                Discard Changes
              </Button>
            </div>
          </div>
        </div>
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
    designationId: blank(person.designationId),
    salaryGradeId: blank(person.salaryGradeId),
    shiftTypeId: blank(person.shiftTypeId),
    legalEntityId: blank(person.currentLegalEntity?.legalEntityId),
    reportsToMembershipId: blank(person.reportsToMembershipId),
    employmentType: blank(person.employmentType),
    employmentStatus: person.employmentStatus || "active",
    joinedOn: dateInputValue(person.joinedOn),
    confirmedOn: dateInputValue(person.confirmedOn),
    workLocation: blank(person.workLocation),
    preferredName: blank(person.profile.preferredName),
    alternatePhone: blank(person.profile.alternatePhone),
    dateOfBirth: looksMasked(person.profile.dateOfBirth)
      ? blank(person.profile.dateOfBirth)
      : dateInputValue(person.profile.dateOfBirth),
    gender: blank(person.profile.gender),
    nationality: blank(person.profile.nationality),
    maritalStatus: blank(person.profile.maritalStatus),
    personalEmail: blank(person.profile.personalEmail),
    bloodGroup: blank(person.profile.bloodGroup),
    emergencyContactName: blank(person.profile.emergencyContactName),
    emergencyContactPhone: blank(person.profile.emergencyContactPhone),
    emergencyContactRelation: blank(person.profile.emergencyContactRelation),
    emergencyContactAddress: blank(person.profile.emergencyContactAddress),
    addressLine1: blank(person.profile.addressLine1),
    addressLine2: blank(person.profile.addressLine2),
    city: blank(person.profile.city),
    state: blank(person.profile.state),
    postalCode: blank(person.profile.postalCode),
    country: blank(person.profile.country),
    permanentAddressLine1: blank(person.profile.permanentAddressLine1),
    permanentAddressLine2: blank(person.profile.permanentAddressLine2),
    permanentCity: blank(person.profile.permanentCity),
    permanentState: blank(person.profile.permanentState),
    permanentPostalCode: blank(person.profile.permanentPostalCode),
    permanentCountry: blank(person.profile.permanentCountry),
    identityDocumentType: blank(person.profile.identityDocumentType),
    identityIssuingCountry: blank(person.profile.identityIssuingCountry),
    identityExpiresOn: dateInputValue(person.profile.identityExpiresOn),
    identityVerificationStatus: blank(person.profile.identityVerificationStatus),
    bankAccountHolderName: blank(person.profile.bankAccountHolderName),
    bankName: blank(person.profile.bankName),
    bankCode: blank(person.profile.bankCode),
    bankBranch: blank(person.profile.bankBranch),
    bankAccountType: blank(person.profile.bankAccountType),
    bankVerificationStatus: blank(person.profile.bankVerificationStatus),
    bankAccountNumber: blank(person.profile.bankAccountNumber),
    governmentId: blank(person.profile.governmentId),
    taxIdentifier: blank(person.profile.taxIdentifier),
    uan: blank(person.profile.uan),
    pfNumber: blank(person.profile.pfNumber),
    esicNumber: blank(person.profile.esicNumber),
    ...Object.fromEntries(
      Object.entries(person.customFields ?? {}).map(([key, value]) => [`custom:${key}`, value]),
    ),
  };
}

const looksMasked = (value: string | null | undefined) => Boolean(value?.includes("*"));

function toDateOnly(value: string | null | undefined) {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || !value.trim()) {
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.includes("*")) {
    return undefined;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const dmy = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(trimmed);
  if (dmy) {
    return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  return trimmed;
}

function dateInputValue(value: string | null | undefined) {
  const next = toDateOnly(value);
  return typeof next === "string" && /^\d{4}-\d{2}-\d{2}$/.test(next) ? next : "";
}
