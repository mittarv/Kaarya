import { ArrowLeft, PencilLine, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { copyResidentialToPermanent, permanentMatchesResidential } from "../lib/same-address";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgPath } from "../lib/paths";
import { submitHandler } from "../lib/catalog";
import { personDisplayName } from "../lib/display-name";
import type { FieldSensitivityPolicy, PeopleOptions, PersonRecord } from "../lib/types";
import Button from "../ui/Button";
import LoadingMark from "../ui/LoadingMark";
import OrgIdentityDocuments from "../ui/OrgIdentityDocuments";
import OrgNamedDocuments from "../ui/OrgNamedDocuments";
import OrgEmployeeCenterCard from "../ui/OrgEmployeeCenterCard";
import OrgEmployeePayslips from "../ui/OrgEmployeePayslips";
import OrgEmployeeOffboard from "../ui/OrgEmployeeOffboard";
import { PersonAvatar } from "../ui/PersonAvatar";
import ConfirmDialog from "../ui/ConfirmDialog";
import { employeeCompletionSections } from "../lib/employee-profile-completion";
import {
  buildSectionPatch,
  isSectionEditable,
  profileNavGroups,
  sectionFormKeys,
  toDateOnly,
  validateProfileSection,
  type ProfileSectionId,
} from "../lib/employee-profile-sections";
import {
  cancelSectionEdit,
  resolveSectionChange,
  restoreSection,
  sectionIsDirty,
} from "../lib/employee-profile-edit";
import { EmployeeProfileNav } from "../ui/EmployeeProfileChrome";
import EmployeeProfileFields, { type ProfileEditor } from "../ui/EmployeeProfileFields";
import { sensitiveEditSurvivesHide } from "../ui/sensitive-field-display";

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

const dateInputValue = (value: string | null | undefined) => {
  const next = toDateOnly(value);
  return typeof next === "string" && /^\d{4}-\d{2}-\d{2}$/.test(next) ? next : "";
};

const looksMasked = (value: string | null | undefined) => Boolean(value?.includes("*"));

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
    workLocation: blank(person.primaryWorkLocation || person.workLocation),
    workType: blank(person.workType),
    primaryWorkLocation: blank(person.primaryWorkLocation || person.workLocation),
    secondaryWorkLocation: blank(person.secondaryWorkLocation),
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

export default function OrgEmployeePage({ personId, inviteId, permissions, onClose }: Props) {
  const { showError, showSuccess } = useAppSnackbar();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const slug = orgSlug || orgSlugFromUser(readUser());
  const peoplePath = orgPath(slug, "people");
  const canEdit = permissions.includes("people.edit");
  const canOffboard = permissions.includes("exit.create_offboarding");
  const canAssignLegalEntity =
    permissions.includes("legal_entity.manage") || permissions.includes("people.edit");
  const [person, setPerson] = useState<PersonRecord | null>(null);
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [sensitivityPolicies, setSensitivityPolicies] = useState<FieldSensitivityPolicy[]>([]);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [sameAsResidential, setSameAsResidential] = useState(false);
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const [section, setSection] = useState<ProfileSectionId>("job");
  const [editingSection, setEditingSection] = useState<ProfileSectionId | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<ProfileSectionId | "close" | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [confirmCancelInvite, setConfirmCancelInvite] = useState(false);
  const [revealedFields, setRevealedFields] = useState<Set<string>>(new Set());
  const [revealEpoch, setRevealEpoch] = useState(0);
  const revealedOriginals = useRef<Record<string, string>>({});
  const formRef = useRef(form);
  formRef.current = form;
  const path = personPath(inviteId, personId);
  const pending = Boolean(inviteId || person?.pending);
  const joiningDateRequired = !pending && person?.isEmployed !== false;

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
    setEditingSection(null);
    setRevealedFields(new Set());
    setRevealEpoch((current) => current + 1);
    revealedOriginals.current = {};
    setOptions(optionsBody.data);
  };

  useEffect(() => {
    void load().catch((err) =>
      showError(err instanceof Error ? err.message : "Could not load this person."),
    );
  }, [personId, inviteId, showError]);

  useEffect(() => {
    if (pending || !personId) {
      setSensitivityPolicies([]);
      return;
    }
    void api<{ success: true; data: { policies: FieldSensitivityPolicy[] } }>(
      "/api/org/field-sensitivity",
    )
      .then((body) => setSensitivityPolicies(body.data.policies))
      .catch(() => setSensitivityPolicies([]));
  }, [pending, personId]);

  const masked = person?.maskedFields;
  const canReveal = person?.canRevealSensitive ?? permissions.includes("people.reveal_sensitive");
  const hasCustomFields =
    sensitivityPolicies.some((row) => row.custom) ||
    Object.keys(person?.customFields ?? {}).length > 0;
  const canViewPayslips =
    !pending &&
    Boolean(person?.membershipId) &&
    (permissions.includes("payroll.view") || permissions.includes("payroll.export"));
  const groups = profileNavGroups({ pending, hasCustomFields, canViewPayslips });
  const visibleIds = groups.flatMap((group) => group.items.map((item) => item.id));
  const activeSection = visibleIds.includes(section) ? section : "job";

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const markRevealed = (key: string) =>
    setRevealedFields((current) => {
      if (current.has(key)) return current;
      const next = new Set(current);
      next.add(key);
      return next;
    });
  const markHidden = (key: string) =>
    setRevealedFields((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });

  const revealSensitive = (formKey: string, maskedKey: string, next: string) => {
    markRevealed(maskedKey);
    const baseline = revealedOriginals.current[formKey];
    const current = formRef.current[formKey] ?? "";
    if (baseline !== undefined && current !== baseline) return;
    revealedOriginals.current[formKey] = next;
    set(formKey, next);
  };

  const hideSensitive = (formKey: string, maskedKey: string) => {
    const current = formRef.current[formKey] ?? "";
    if (!sensitiveEditSurvivesHide(current, revealedOriginals.current[formKey])) {
      markHidden(maskedKey);
    }
  };

  const editingKeys = editingSection ? sectionFormKeys(editingSection, { pending, form }) : [];
  const dirty = editingSection !== null && sectionIsDirty(editingKeys, form, snapshot);
  const editing = editingSection === activeSection;

  useEffect(() => {
    if (!sameAsResidential || editingSection !== "personal") return;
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
    editingSection,
    form.addressLine1,
    form.addressLine2,
    form.city,
    form.state,
    form.postalCode,
    form.country,
  ]);

  const resetReveal = () => {
    setRevealedFields(new Set());
    revealedOriginals.current = {};
    setRevealEpoch((current) => current + 1);
  };

  const onCancel = () => {
    if (!editingSection) {
      setConfirmTarget(null);
      return;
    }
    const restored = cancelSectionEdit(
      sectionFormKeys(editingSection, { pending, form }),
      form,
      snapshot,
    );
    setForm(restored.form);
    setSameAsResidential(permanentMatchesResidential(snapshot));
    setEditingSection(null);
    resetReveal();
    setConfirmTarget(null);
  };

  const discardAndLeave = () => {
    const keys = editingSection ? sectionFormKeys(editingSection, { pending, form }) : [];
    const restored = restoreSection(keys, form, snapshot);
    setForm(restored);
    setSameAsResidential(permanentMatchesResidential(snapshot));
    setEditingSection(null);
    resetReveal();
    const target = confirmTarget;
    setConfirmTarget(null);
    if (target === "close") onClose?.();
    else if (target) setSection(target);
  };

  const requestClose = () => {
    if (!onClose) return;
    if (dirty) {
      setConfirmTarget("close");
      return;
    }
    onClose();
  };

  const requestSection = (id: string) => {
    if (id === activeSection) return;
    const next = resolveSectionChange({
      dirty,
      discard: false,
      currentSection: activeSection,
      nextSection: id,
    });
    if (next.blocked) {
      setConfirmTarget(id as ProfileSectionId);
      return;
    }
    setSection(id as ProfileSectionId);
    setEditingSection(null);
    resetReveal();
  };

  const startEdit = () => {
    if (!canEdit || !isSectionEditable(activeSection)) return;
    setEditingSection(activeSection);
  };

  const onSave = submitHandler(async () => {
    if (!person || !editingSection || editingSection === "documents") return;
    const problem = validateProfileSection(editingSection, form, snapshot, {
      pending,
      isAdmin: person.roleSlug === "org_admin",
      joiningDateRequired,
    });
    if (problem) throw new Error(problem);
    setSaving(true);
    try {
      const body = await api<{ success: true; message: string; data: PersonRecord }>(path, {
        method: "PATCH",
        body: JSON.stringify(
          buildSectionPatch(editingSection, form, {
            pending,
            isAdmin: person.roleSlug === "org_admin",
            joiningDateRequired,
            maskedFields: masked,
            revealed: revealedFields,
            expectedUpdatedAt: person.updatedAt,
          }),
        ),
      });
      let nextPerson = body.data;
      if (
        editingSection === "job" &&
        canAssignLegalEntity &&
        !pending &&
        person.membershipId &&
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
      setEditingSection(null);
      resetReveal();
      showSuccess(body.message);
    } finally {
      setSaving(false);
    }
  }, showError);

  if (!person) {
    return <LoadingMark label={pending ? "Loading invite" : "Loading person"} />;
  }

  const canManageInvite = permissions.includes("people.invite") || canEdit;
  const isAdmin = person.roleSlug === "org_admin";
  const displayName =
    personDisplayName(
      person.firstName,
      person.lastName,
      readUser()?.memberships?.[0]?.organization.name,
      person.email,
    ) || person.email;
  const isOffboarding = person.employmentStatus === "offboarding";
  const isOffboarded =
    person.employmentStatus === "offboarded" || person.employmentStatus === "deactivated";
  const isActive = person.employmentStatus === "active";
  const completionSections = employeeCompletionSections(person);
  const completedSectionCount = completionSections.filter((row) => row.complete).length;
  const completionPercent = completionSections.length
    ? Math.round((completedSectionCount / completionSections.length) * 100)
    : 0;
  const remainingCount = completionSections.length - completedSectionCount;
  const sectionMeta = groups
    .flatMap((group) => group.items)
    .find((item) => item.id === activeSection);
  const sectionTitle = sectionMeta?.label || "Job Details";
  const showSectionEdit = canEdit && isSectionEditable(activeSection);
  const editor: ProfileEditor = {
    editing,
    pending,
    canAssignLegalEntity,
    joiningDateRequired,
    isAdmin,
    person,
    form,
    snapshot,
    options,
    masked,
    canReveal,
    revealEpoch,
    sameAsResidential,
    policies: sensitivityPolicies,
    onSameAsResidential: (next) => {
      setSameAsResidential(next);
      if (next) setForm((current) => copyResidentialToPermanent(current));
    },
    set,
    setForm,
    revealSensitive,
    markRevealed,
    hideSensitive,
  };

  const onResendInvite = async () => {
    if (!inviteId) return;
    setInviteBusy(true);
    try {
      const body = await api<{ success: true; message: string; data: PersonRecord }>(
        `/api/org/employees/invites/${inviteId}/resend`,
        { method: "POST", body: JSON.stringify({ email: form.email }) },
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

  return (
    <div className="org-stack employee-view-page">
      <div className="employee-view-topbar">
        {onClose ? (
          <button
            type="button"
            className="employee-view-back"
            onClick={requestClose}
            aria-label="Back"
          >
            <ArrowLeft size={16} strokeWidth={2.2} aria-hidden />
          </button>
        ) : (
          <Link className="employee-view-back" to={peoplePath} aria-label="Back">
            <ArrowLeft size={16} strokeWidth={2.2} aria-hidden />
          </Link>
        )}
      </div>

      {pending ? (
        <section className="dash-profile-banner" role="region" aria-label="Onboarding in progress">
          <div className="dash-profile-banner-body">
            <h3 className="dash-profile-banner-title">Onboarding in progress</h3>
            <p className="dash-profile-banner-text">
              This person has not finished onboarding. Complete the job details that are still
              outstanding.
            </p>
          </div>
        </section>
      ) : null}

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
            {isActive && !pending ? (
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
                  pending
                    ? "is-neutral"
                    : isActive
                      ? "is-active"
                      : isOffboarding
                        ? "is-progress"
                        : isOffboarded
                          ? "is-offboarded"
                          : "is-neutral"
                }`}
              >
                {pending
                  ? "Pending"
                  : isActive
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
                <span className="preview-bar-val">
                  {person.primaryWorkLocation || person.workLocation || "Not provided"}
                </span>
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
              {completionSections.map((sec) => (
                <span
                  key={sec.label}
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

      <div className="employee-profile-layout">
        <EmployeeProfileNav groups={groups} activeId={activeSection} onSelect={requestSection} />
        <section className="employee-profile-panel" aria-label={sectionTitle}>
          <form
            className={editing ? "is-editing" : undefined}
            onSubmit={(event) => {
              if (!editing) {
                event.preventDefault();
                return;
              }
              void onSave(event);
            }}
          >
            <div className="employee-profile-panel-head">
              <h2>{sectionTitle}</h2>
              <div className="employee-profile-panel-actions">
                {showSectionEdit && !editing ? (
                  <Button type="button" variant="ghost" className="btn-sm" onClick={startEdit}>
                    <PencilLine size={16} className="employee-profile-edit-icon" aria-hidden />
                    Edit
                  </Button>
                ) : null}
              </div>
            </div>
            <div className="employee-profile-scroll">
              <EmployeeProfileFields section={activeSection} editor={editor} />
            </div>
            {editing ? (
              <div className="form-save-actions employee-form-actions">
                <Button
                  type="button"
                  variant="ghost"
                  className="btn-sm"
                  onClick={onCancel}
                  disabled={saving}
                >
                  Cancel
                </Button>
                <Button type="submit" className="btn-sm" disabled={saving}>
                  {saving ? "Saving…" : "Save Changes"}
                </Button>
              </div>
            ) : null}
          </form>
          {activeSection === "job" && !pending && person.membershipId ? (
            <OrgEmployeeCenterCard
              membershipId={person.membershipId}
              joiningDate={person.joinedOn}
              permissions={permissions}
              canEdit={canEdit}
            />
          ) : null}
          {activeSection === "identity" && !pending && personId ? (
            <OrgIdentityDocuments
              endpoint={`/api/org/employees/${person.id}/identity-documents`}
              canEdit={canEdit && permissions.includes("documents.upload")}
              onChanged={() => void load()}
            />
          ) : null}
          {activeSection === "bank" && !pending && personId ? (
            <div className="employee-profile-documents">
              <OrgNamedDocuments
                endpoint={`/api/org/employees/${personId}/documents`}
                canEdit={canEdit && !pending}
                canView={permissions.includes("documents.read")}
                canUpload={permissions.includes("documents.upload")}
                canDelete={permissions.includes("documents.delete")}
                documentType="bank_statutory"
                includeTypes={["bank_statutory", "tax_form"]}
                title="Related Documents"
                hint="Add bank or social security documents with a name and a file."
              />
            </div>
          ) : null}
          {activeSection === "documents" && !pending && personId ? (
            <OrgNamedDocuments
              endpoint={`/api/org/employees/${personId}/documents`}
              canEdit={canEdit}
              canView={permissions.includes("documents.read")}
              canUpload={permissions.includes("documents.upload")}
              canDelete={permissions.includes("documents.delete")}
              title="Related Documents"
              hint="Add other documents with a name and a file. Identity, bank, and social security files stay in their own groups."
            />
          ) : null}
          {activeSection === "payslips" && !pending && person.membershipId ? (
            <OrgEmployeePayslips
              membershipId={person.membershipId}
              employeeNumber={person.employeeNumber}
              employeeName={displayName}
            />
          ) : null}
        </section>
      </div>

      {!pending && personId ? (
        <OrgEmployeeOffboard
          person={person}
          canEdit={canEdit}
          canOffboard={canOffboard}
          onChanged={(next) => {
            setPerson(next);
            const nextForm = formFrom(next);
            setForm(nextForm);
            setSnapshot(nextForm);
            setSameAsResidential(permanentMatchesResidential(nextForm));
            resetReveal();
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
      {confirmTarget ? (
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
              <Button type="button" onClick={() => setConfirmTarget(null)}>
                Continue Editing
              </Button>
              <Button variant="ghost" type="button" onClick={discardAndLeave}>
                Discard Changes
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
