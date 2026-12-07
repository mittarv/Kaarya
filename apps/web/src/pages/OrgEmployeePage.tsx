import { ArrowLeft, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { copyResidentialToPermanent, permanentMatchesResidential } from "../lib/same-address";
import { orgSlugFromUser, readUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { orgPath } from "../lib/paths";
import { personDisplayName } from "../lib/display-name";
import { splitIdentityDocumentType } from "../lib/profile-display";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import type {
  EmployeeDocument,
  FieldSensitivityPolicy,
  PeopleOptions,
  PersonRecord,
} from "../lib/types";
import Button from "../ui/Button";
import { isAbortError } from "../ui/DocumentLoadError";
import LoadingMark from "../ui/LoadingMark";
import OrgIdentityDocuments, { type IdentityDocument } from "../ui/OrgIdentityDocuments";
import OrgNamedDocuments, { type OrgNamedDocumentsHandle } from "../ui/OrgNamedDocuments";
import OrgEmployeeCenterCard from "../ui/OrgEmployeeCenterCard";
import OrgEmployeePayslips from "../ui/OrgEmployeePayslips";
import OrgEmployeeOffboard from "../ui/OrgEmployeeOffboard";
import ConfirmDialog from "../ui/ConfirmDialog";
import { employeeCompletionSections } from "../lib/employee-profile-completion";
import {
  adminEmployeeNavGroups,
  buildSectionPatch,
  fieldChangeHighlightStatus,
  isSectionEditable,
  mergePendingDocumentBadges,
  pendingOnlyProfileStatuses,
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
import {
  EmployeeProfileHero,
  EmployeeProfileNav,
  ProfilePanelHead,
  ProfileSaveConfirmModal,
} from "../ui/EmployeeProfileChrome";
import EmployeeProfileFields, { type ProfileEditor } from "../ui/EmployeeProfileFields";
import { sensitiveEditSurvivesHide } from "../ui/sensitive-field-display";

type Props = {
  personId?: string;
  inviteId?: string;
  permissions: string[];
  readOnly?: boolean;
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
    ...splitIdentityDocumentType(person.profile.identityDocumentType),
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

export default function OrgEmployeePage({
  personId,
  inviteId,
  permissions,
  readOnly = false,
  onClose,
}: Props) {
  const { showError, showSuccess, clear } = useAppSnackbar();
  const countries = useCountryCatalog();
  const { orgSlug } = useParams<{ orgSlug: string }>();
  const slug = orgSlug || orgSlugFromUser(readUser());
  const peoplePath = orgPath(slug, "people");
  const [person, setPerson] = useState<PersonRecord | null>(null);
  const canEdit = !readOnly && permissions.includes("people.edit") && (person?.canEdit ?? true);
  const canOffboard = !readOnly && permissions.includes("exit.create_offboarding");
  const canAssignLegalEntity =
    !readOnly &&
    (person?.canEdit ?? true) &&
    (permissions.includes("legal_entity.manage") || permissions.includes("people.edit"));
  const [options, setOptions] = useState<PeopleOptions | null>(null);
  const [sensitivityPolicies, setSensitivityPolicies] = useState<FieldSensitivityPolicy[]>([]);
  const [identityDocuments, setIdentityDocuments] = useState<IdentityDocument[] | null>(null);
  const [personDocuments, setPersonDocuments] = useState<EmployeeDocument[] | null>(null);
  const [hasPendingUploadFiles, setHasPendingUploadFiles] = useState(false);
  const namedDocsRef = useRef<OrgNamedDocumentsHandle>(null);
  const [saving, setSaving] = useState(false);
  const [showSaveConfirmModal, setShowSaveConfirmModal] = useState(false);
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

  const load = async (signal?: AbortSignal) => {
    const [personBody, optionsBody] = await Promise.all([
      api<{ success: true; data: PersonRecord }>(path, { signal }),
      api<{ success: true; data: PeopleOptions }>("/api/org/employees/options", { signal }),
    ]);
    if (signal?.aborted) return;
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

  const refreshIdentitySection = async () => {
    const personBody = await api<{ success: true; data: PersonRecord }>(path);
    setPerson(personBody.data);
    const identityFields = {
      ...splitIdentityDocumentType(personBody.data.profile.identityDocumentType),
      identityIssuingCountry: blank(personBody.data.profile.identityIssuingCountry),
      identityExpiresOn: dateInputValue(personBody.data.profile.identityExpiresOn),
      identityVerificationStatus: blank(personBody.data.profile.identityVerificationStatus),
      governmentId: blank(personBody.data.profile.governmentId),
    };
    setForm((current) => ({ ...current, ...identityFields }));
    setSnapshot((current) => ({ ...current, ...identityFields }));
  };

  useEffect(() => {
    setIdentityDocuments(null);
    setPersonDocuments(null);
    const controller = new AbortController();
    void load(controller.signal).catch((err) => {
      if (controller.signal.aborted || isAbortError(err)) return;
      showError(err instanceof Error ? err.message : "Could not load this person.");
    });
    return () => controller.abort();
  }, [personId, inviteId, showError]);

  useEffect(() => {
    if (pending || !personId) return;
    const refreshOnFocus = () => {
      if (document.visibilityState === "hidden" || editingSection || saving) return;
      void load().catch(() => undefined);
      setIdentityDocuments(null);
      setPersonDocuments(null);
    };
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnFocus);
    return () => {
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
    };
  }, [personId, pending, editingSection, saving]);

  useEffect(() => {
    if (pending || !personId) {
      setSensitivityPolicies([]);
      return;
    }
    const controller = new AbortController();
    void api<{ success: true; data: { policies: FieldSensitivityPolicy[] } }>(
      "/api/org/field-sensitivity",
      { signal: controller.signal },
    )
      .then((body) => {
        if (!controller.signal.aborted) setSensitivityPolicies(body.data.policies);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSensitivityPolicies([]);
      });
    return () => controller.abort();
  }, [pending, personId]);

  const masked = person?.maskedFields;
  const canReveal = person?.canRevealSensitive ?? permissions.includes("people.reveal_sensitive");
  const canViewPayslips =
    !pending &&
    Boolean(person?.membershipId) &&
    (permissions.includes("payroll.view") || permissions.includes("payroll.export"));
  const groups = adminEmployeeNavGroups(pending);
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
  const dirty =
    editingSection !== null &&
    (sectionIsDirty(editingKeys, form, snapshot) ||
      (editingSection === "bank" && hasPendingUploadFiles));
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
      setShowSaveConfirmModal(false);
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
    setShowSaveConfirmModal(false);
  };

  const discardAndLeave = () => {
    const keys = editingSection ? sectionFormKeys(editingSection, { pending, form }) : [];
    const restored = restoreSection(keys, form, snapshot);
    setForm(restored);
    setSameAsResidential(permanentMatchesResidential(snapshot));
    clear();
    setEditingSection(null);
    resetReveal();
    setShowSaveConfirmModal(false);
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
    clear();
    setSection(id as ProfileSectionId);
    setEditingSection(null);
    resetReveal();
    setShowSaveConfirmModal(false);
  };

  const startEdit = () => {
    if (!canEdit || !isSectionEditable(activeSection)) return;
    setEditingSection(activeSection);
  };

  const handleSaveSubmit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!person || !editingSection || editingSection === "documents" || saving) return;
    const problem = validateProfileSection(editingSection, form, snapshot, {
      pending,
      isAdmin: person.roleSlug === "org_admin",
      joiningDateRequired,
      maskedFields: masked,
      revealed: revealedFields,
      countries,
    });
    if (problem) {
      showError(problem);
      return;
    }
    if (editingSection === "bank") {
      const docsProblem = namedDocsRef.current?.validateRequired();
      if (docsProblem) {
        showError(docsProblem);
        return;
      }
    }
    setShowSaveConfirmModal(true);
  };

  const executeSave = async () => {
    if (!person || !editingSection || editingSection === "documents") return;
    setSaving(true);
    try {
      if (editingSection === "bank" && namedDocsRef.current?.hasPendingFiles()) {
        const uploaded = await namedDocsRef.current.uploadPending();
        if (!uploaded) {
          setShowSaveConfirmModal(false);
          return;
        }
      }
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
      setShowSaveConfirmModal(false);
      showSuccess(body.message);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not save changes.");
    } finally {
      setSaving(false);
    }
  };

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
  const completionSections = employeeCompletionSections(person);
  const sectionMeta = groups
    .flatMap((group) => group.items)
    .find((item) => item.id === activeSection);
  const sectionTitle = sectionMeta?.label || "Job Details";
  const adminPendingStatuses = pendingOnlyProfileStatuses(person.profileChangeStatuses);
  const sectionPendingBadges = pending
    ? []
    : mergePendingDocumentBadges(adminPendingStatuses, activeSection, {
        documents: personDocuments,
        identityDocuments,
        identityVerificationStatus: person.profile.identityVerificationStatus,
        fallbackPendingChanges: person.pendingProfileChanges,
      });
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
    highlightedFieldStatus: (formKey) =>
      pending
        ? null
        : fieldChangeHighlightStatus(adminPendingStatuses, activeSection, formKey, form),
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
    <div className="org-stack employee-view-page profile-page">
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

      <EmployeeProfileHero
        firstName={person.firstName}
        lastName={person.lastName}
        email={person.email}
        avatarUrl={person.avatarUrl}
        displayName={displayName}
        jobTitle={person.designation?.name || person.roleName || "No job title"}
        pending={pending}
        employmentStatus={person.employmentStatus}
        employeeNumber={person.employeeNumber}
        departmentName={person.department?.name}
        workLocation={person.primaryWorkLocation || person.workLocation}
        employmentType={person.employmentType}
        reportsToName={person.reportsTo?.name}
        completionSections={completionSections}
      />

      <div className="profile-tabs-card">
        <EmployeeProfileNav
          groups={groups}
          activeId={activeSection}
          onSelect={requestSection}
          variant="horizontal"
        />
      </div>

      <div className="employee-profile-layout is-horizontal">
        <section
          className={`employee-profile-panel${activeSection === "bank" ? " is-bank-layout" : ""}`}
          aria-label={sectionTitle}
        >
          {activeSection === "payslips" && !pending && person.membershipId ? (
            <>
              <ProfilePanelHead
                activeSection={activeSection}
                canEdit={false}
                editing={false}
                saving={false}
                onStartEdit={startEdit}
                onCancel={onCancel}
              />
              <div className="employee-profile-scroll">
                {canViewPayslips ? (
                  <OrgEmployeePayslips
                    membershipId={person.membershipId}
                    employeeNumber={person.employeeNumber}
                    employeeName={displayName}
                  />
                ) : (
                  <p className="hint">
                    You do not have permission to view payslips for this employee.
                  </p>
                )}
              </div>
            </>
          ) : (
            <form
              className={editing ? "is-editing" : undefined}
              onSubmit={(event) => {
                if (!editing) {
                  event.preventDefault();
                  return;
                }
                handleSaveSubmit(event);
              }}
            >
              {activeSection !== "bank" ? (
                <ProfilePanelHead
                  activeSection={activeSection}
                  canEdit={showSectionEdit}
                  editing={editing}
                  saving={saving}
                  pendingBadges={sectionPendingBadges}
                  onStartEdit={startEdit}
                  onCancel={onCancel}
                />
              ) : null}
              <div className="employee-profile-scroll">
                <EmployeeProfileFields
                  section={activeSection}
                  editor={editor}
                  panelHead={
                    activeSection === "bank" ? (
                      <ProfilePanelHead
                        activeSection={activeSection}
                        canEdit={showSectionEdit}
                        editing={editing}
                        saving={saving}
                        pendingBadges={sectionPendingBadges}
                        onStartEdit={startEdit}
                        onCancel={onCancel}
                      />
                    ) : undefined
                  }
                />
                {activeSection === "identity" && !pending && personId ? (
                  <OrgIdentityDocuments
                    endpoint={`/api/org/employees/${person.id}/identity-documents`}
                    canEdit={canEdit && permissions.includes("documents.upload")}
                    editing={editing}
                    initialRows={identityDocuments}
                    onLoaded={setIdentityDocuments}
                    profileValues={{
                      documentType: form.identityDocumentType,
                      otherDocumentType: form.identityDocumentOtherType,
                      documentNumber: form.governmentId,
                      issuingCountry: form.identityIssuingCountry,
                      expiresOn: form.identityExpiresOn,
                    }}
                    onChanged={() => void refreshIdentitySection()}
                    showRejectedHighlight={false}
                  />
                ) : null}
                {activeSection === "bank" && !pending && personId ? (
                  <div className="employee-profile-documents employee-profile-subcard">
                    <OrgNamedDocuments
                      ref={namedDocsRef}
                      endpoint={`/api/org/employees/${personId}/documents`}
                      canEdit={canEdit && !pending}
                      editing={editing}
                      canView={permissions.includes("documents.read")}
                      canUpload={canEdit && !pending && permissions.includes("documents.upload")}
                      canDelete={canEdit && !pending && permissions.includes("documents.delete")}
                      documentType="bank_statutory"
                      includeTypes={["bank_statutory", "tax_form"]}
                      initialDocuments={personDocuments}
                      onLoaded={setPersonDocuments}
                      onPendingChange={setHasPendingUploadFiles}
                      title="Related Documents"
                      showRejectedHighlight={false}
                      quickDocuments={[
                        { title: "Aadhaar", required: true },
                        { title: "PAN", required: true },
                      ]}
                    />
                  </div>
                ) : null}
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
          )}
          {activeSection === "job" && !pending && person.membershipId ? (
            <OrgEmployeeCenterCard
              membershipId={person.membershipId}
              joiningDate={person.joinedOn}
              permissions={permissions}
              canEdit={canEdit}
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

      <ProfileSaveConfirmModal
        open={showSaveConfirmModal}
        saving={saving}
        titleId="employee-save-confirm-title"
        onClose={() => setShowSaveConfirmModal(false)}
        onConfirm={() => void executeSave()}
      />
    </div>
  );
}
