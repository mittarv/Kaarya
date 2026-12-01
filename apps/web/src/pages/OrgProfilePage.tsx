import Select from "../ui/Select";
import { Link } from "react-router-dom";
import { formatDmy } from "../lib/dates";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Eye, FileText, Info, Paperclip, Send, Trash2, X, Pencil } from "lucide-react";
import { api } from "../lib/api";
import { readUser, saveSession, getToken, orgSlugFromUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { personDisplayName } from "../lib/display-name";
import { orgPath } from "../lib/paths";
import { copyResidentialToPermanent, permanentMatchesResidential } from "../lib/same-address";
import { employeeCompletionSections } from "../lib/employee-profile-completion";
import {
  profileNavGroups,
  sectionFormKeys,
  type ProfileSectionId,
} from "../lib/employee-profile-sections";
import {
  cancelSectionEdit,
  resolveSectionChange,
  restoreSection,
  sectionIsDirty,
} from "../lib/employee-profile-edit";
import { validateMobileNumber, validatePostalCode } from "../lib/profile-contact";
import {
  EmployeeProfileNav,
  NonEmployeeOnboardingCard,
  showNonEmployeeOnboarding,
} from "../ui/EmployeeProfileChrome";
import EmployeeProfileFields, { type ProfileEditor } from "../ui/EmployeeProfileFields";
import { sensitiveEditSurvivesHide } from "../ui/sensitive-field-display";
import { identityExpiryRule } from "../lib/profile-display";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import type { EmployeeDocument, EmployeeDocumentType, ExitCase, PersonRecord } from "../lib/types";
import Button from "../ui/Button";
import Callout from "../ui/Callout";
import { isAbortError } from "../ui/DocumentLoadError";
import LoadingMark from "../ui/LoadingMark";
import OrgIdentityDocuments, { type IdentityDocument } from "../ui/OrgIdentityDocuments";
import OrgNamedDocuments from "../ui/OrgNamedDocuments";
import { PersonAvatar } from "../ui/PersonAvatar";
import { fieldIsMasked } from "../ui/SensitiveField";

const PROFILE_MODAL_FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const keepProfileModalFocusInside = (event: KeyboardEvent, container: HTMLElement | null) => {
  if (!container) return;
  const items = [...container.querySelectorAll<HTMLElement>(PROFILE_MODAL_FOCUSABLE)].filter(
    (el) => el.getClientRects().length > 0,
  );
  if (items.length === 0) {
    event.preventDefault();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  const outside = !container.contains(active);
  if (event.shiftKey && (active === first || outside)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || outside)) {
    event.preventDefault();
    first.focus();
  }
};

type ProfilePermissions = {
  canEditJob: boolean;
  canEditPersonal: boolean;
  canEditIdentity: boolean;
  canEditBank: boolean;
  canEditStatutory: boolean;
  canManageDocuments: boolean;
  canRevealSensitive: boolean;
};

type SelfProfile = PersonRecord & {
  profileComplete: boolean;
  missingFields: string[];
  documents?: EmployeeDocument[];
  documentTypes?: EmployeeDocumentType[];
  permissions?: ProfilePermissions;
  pendingProfileChange?: {
    id: string;
    section: string;
    createdAt: string;
  } | null;
};

const addNoticeDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return iso;
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

const formatRequestId = (id?: string | null) => {
  if (!id) return "EX-000123";
  if (id.startsWith("EX-")) return id;
  const digits = id
    .replace(/[^0-9a-fA-F]/g, "")
    .slice(0, 6)
    .toUpperCase();
  return `EX-${digits.padStart(6, "0")}`;
};

const formatExitDate = (dateStr?: string | null) => formatDmy(dateStr);

const formatExitStatusLabel = (status?: string | null) => {
  switch (status) {
    case "draft":
      return "Pending Approval";
    case "acknowledged":
      return "Acknowledged";
    case "notice":
      return "Notice Period";
    case "clearance":
      return "Clearance";
    case "settlement":
      return "Settlement";
    case "closed":
      return "Closed";
    default:
      return "Pending Approval";
  }
};

export default function OrgProfilePage({
  roleName,
  onUserNameChange,
  onDirtyChange,
  isEmployed = true,
  canManageOnboarding = false,
}: {
  roleName?: string;
  permissions?: string[];
  onUserNameChange?: (name: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  /** False for an admin who has not onboarded as an employee. */
  isEmployed?: boolean;
  canManageOnboarding?: boolean;
}) {
  const { showError, showSuccess, clear } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showSaveConfirmModal, setShowSaveConfirmModal] = useState(false);
  const saveModalRef = useRef<HTMLDivElement>(null);
  const saveModalOpenerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!showSaveConfirmModal) return;
    saveModalOpenerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = saveModalRef.current;
    const focusTarget =
      dialog?.querySelector<HTMLElement>(
        "button:not([disabled]).profile-save-modal-btn-confirm, button:not([disabled])",
      ) ?? dialog;
    focusTarget?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        event.preventDefault();
        setShowSaveConfirmModal(false);
        return;
      }
      if (event.key === "Tab") {
        keepProfileModalFocusInside(event, saveModalRef.current);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (saveModalOpenerRef.current?.isConnected) {
        saveModalOpenerRef.current.focus();
      }
    };
  }, [showSaveConfirmModal, saving]);
  const [form, setForm] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState<SelfProfile | null>(null);
  const [identityDocuments, setIdentityDocuments] = useState<IdentityDocument[] | null>(null);
  const [profileDocuments, setProfileDocuments] = useState<EmployeeDocument[] | null>(null);
  const [section, setSection] = useState<ProfileSectionId>("job");
  const [editingSection, setEditingSection] = useState<ProfileSectionId | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<ProfileSectionId | null>(null);
  const [sameAsResidential, setSameAsResidential] = useState(false);
  const [revealEpoch, setRevealEpoch] = useState(0);
  const revealedOriginals = useRef<Record<string, string>>({});
  const formRef = useRef<Record<string, string>>({});
  const [revealedFields, setRevealedFields] = useState<Set<string>>(new Set());
  const user = readUser();
  const slug = orgSlugFromUser(user);
  const orgName = user?.memberships?.[0]?.organization.name;
  const countries = useCountryCatalog();
  const revealPath = "/api/org/me/profile/reveal-field";

  // Exit Case & Handover States
  const [activeExitCase, setActiveExitCase] = useState<ExitCase | null>(null);
  const [showExitModal, setShowExitModal] = useState(false);
  const [exitSubmitting, setExitSubmitting] = useState(false);

  // Voluntary Exit Form State
  const [proposedLwd, setProposedLwd] = useState("");
  const [noticeDays, setNoticeDays] = useState(30);
  const [exitReason, setExitReason] = useState("");
  const [personalEmail, setPersonalEmail] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [resignationFile, setResignationFile] = useState<File | null>(null);

  useEffect(() => {
    if (!isEmployed) {
      setActiveExitCase(null);
      return;
    }
    const controller = new AbortController();
    void api<{ success: true; data: ExitCase[] }>("/api/org/exit/cases?mine=true", {
      signal: controller.signal,
    })
      .then((res) => {
        if (controller.signal.aborted) return;
        const cases = res.data || [];
        const current = cases.find((c) => c.status !== "closed") || null;
        setActiveExitCase(current);
      })
      .catch(() => {
        // Silently ignore if not authorized or aborted
      });
    return () => controller.abort();
  }, [isEmployed]);

  const openExitModal = async () => {
    if (!personalEmail && (form.personalEmail || meta?.profile?.personalEmail)) {
      setPersonalEmail(form.personalEmail || meta?.profile?.personalEmail || "");
    }
    if (!contactNumber && (form.phone || form.alternatePhone || meta?.profile?.phone)) {
      setContactNumber(form.phone || form.alternatePhone || meta?.profile?.phone || "");
    }
    try {
      const previewRes = await api<{
        success: true;
        data: { applicableNoticeDays: number; earliestRelievingDate: string };
      }>("/api/org/exit/notice-preview");
      if (previewRes.data?.applicableNoticeDays) {
        setNoticeDays(previewRes.data.applicableNoticeDays);
      }
      if (!proposedLwd) {
        setProposedLwd(new Date().toISOString().slice(0, 10));
      }
    } catch {
      if (!proposedLwd) {
        setProposedLwd(new Date().toISOString().slice(0, 10));
      }
    }
    setShowExitModal(true);
  };

  const handleExitSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!proposedLwd) {
      showError("Please choose the date you want to start serving notice.");
      return;
    }
    if (!exitReason) {
      showError("Please select the primary reason for leaving.");
      return;
    }

    setExitSubmitting(true);
    try {
      const res = await api<{ success: true; message: string; data: ExitCase }>(
        "/api/org/exit/cases/voluntary",
        {
          method: "POST",
          body: JSON.stringify({
            noticeStartsOn: proposedLwd,
            values: {
              reason_for_leaving: exitReason,
              personal_email: personalEmail,
              contact_number: contactNumber,
            },
          }),
        },
      );
      const created = res.data;
      let documentError: string | null = null;
      if (created?.id && resignationFile) {
        try {
          const letter = new FormData();
          letter.append("document", resignationFile);
          letter.append("title", resignationFile.name);
          letter.append("fieldKey", "resignation_letter");
          await api(`/api/org/exit/cases/${created.id}/documents`, {
            method: "POST",
            body: letter,
          });
        } catch (uploadErr) {
          documentError =
            uploadErr instanceof Error
              ? uploadErr.message
              : "The resignation was submitted, but the document could not be uploaded.";
        }
      }
      setResignationFile(null);
      setActiveExitCase(created);
      setShowExitModal(false);
      if (documentError) {
        showError(documentError);
      } else {
        showSuccess(
          "Exit request submitted",
          `Request ${formatRequestId(created.id)}. You can track its status in your profile.`,
        );
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to submit resignation request.");
    } finally {
      setExitSubmitting(false);
    }
  };

  const applyProfile = (data: SelfProfile) => {
    const next = {
      email: data.email || "",
      firstName: data.firstName || "",
      lastName: data.lastName || "",
      phone: data.phone || data.profile.phone || "",
      employeeNumber: data.employeeNumber || "",
      departmentId: data.departmentId || "",
      designationId: data.designationId || "",
      salaryGradeId: data.salaryGradeId || "",
      shiftTypeId: data.shiftTypeId || "",
      legalEntityId: data.currentLegalEntity?.legalEntityId || "",
      reportsToMembershipId: data.reportsToMembershipId || "",
      employmentType: data.employmentType || "",
      employmentStatus: data.employmentStatus || "",
      joinedOn: data.joinedOn?.slice(0, 10) || "",
      confirmedOn: data.confirmedOn?.slice(0, 10) || "",
      workType: data.workType || "",
      primaryWorkLocation: data.primaryWorkLocation || data.workLocation || "",
      secondaryWorkLocation: data.secondaryWorkLocation || "",
      preferredName: data.profile.preferredName || "",
      alternatePhone: data.profile.alternatePhone || "",
      dateOfBirth: data.profile.dateOfBirth?.slice(0, 10) || "",
      gender: data.profile.gender || "",
      nationality: data.profile.nationality || "",
      maritalStatus: data.profile.maritalStatus || "",
      personalEmail: data.profile.personalEmail || "",
      bloodGroup: data.profile.bloodGroup || "",
      emergencyContactName: data.profile.emergencyContactName || "",
      emergencyContactPhone: data.profile.emergencyContactPhone || "",
      emergencyContactRelation: data.profile.emergencyContactRelation || "",
      addressLine1: data.profile.addressLine1 || "",
      addressLine2: data.profile.addressLine2 || "",
      city: data.profile.city || "",
      state: data.profile.state || "",
      postalCode: data.profile.postalCode || "",
      country: data.profile.country || "",
      permanentAddressLine1: data.profile.permanentAddressLine1 || "",
      permanentAddressLine2: data.profile.permanentAddressLine2 || "",
      permanentCity: data.profile.permanentCity || "",
      permanentState: data.profile.permanentState || "",
      permanentPostalCode: data.profile.permanentPostalCode || "",
      permanentCountry: data.profile.permanentCountry || "",
      identityDocumentType: data.profile.identityDocumentType || "",
      identityIssuingCountry: data.profile.identityIssuingCountry || "",
      identityExpiresOn: data.profile.identityExpiresOn?.slice(0, 10) || "",
      identityVerificationStatus: data.profile.identityVerificationStatus || "",
      governmentId: data.profile.governmentId || "",
      bankAccountHolderName: data.profile.bankAccountHolderName || "",
      bankName: data.profile.bankName || "",
      bankCode: data.profile.bankCode || "",
      bankBranch: data.profile.bankBranch || "",
      bankAccountType: data.profile.bankAccountType || "",
      bankVerificationStatus: data.profile.bankVerificationStatus || "",
      bankAccountNumber: data.profile.bankAccountNumber || "",
      taxIdentifier: data.profile.taxIdentifier || "",
      uan: data.profile.uan || "",
      pfNumber: data.profile.pfNumber || "",
      esicNumber: data.profile.esicNumber || "",
    };
    setMeta(data);
    setProfileDocuments(data.documents ?? null);
    setForm(next);
    setSnapshot(next);
    setSameAsResidential(permanentMatchesResidential(next));
    setEditingSection(null);
    setRevealedFields(new Set());
    setRevealEpoch((current) => current + 1);
    revealedOriginals.current = {};
  };

  const refreshIdentitySection = async () => {
    const body = await api<{ success: true; data: SelfProfile }>("/api/org/me/profile");
    const data = body.data;
    const identityFields = {
      identityDocumentType: data.profile.identityDocumentType || "",
      identityIssuingCountry: data.profile.identityIssuingCountry || "",
      identityExpiresOn: data.profile.identityExpiresOn?.slice(0, 10) || "",
      governmentId: data.profile.governmentId || "",
    };
    setMeta(data);
    setForm((current) => ({ ...current, ...identityFields }));
    setSnapshot((current) => ({ ...current, ...identityFields }));
  };

  useEffect(() => {
    const controller = new AbortController();
    void api<{ success: true; data: SelfProfile }>("/api/org/me/profile", {
      signal: controller.signal,
    })
      .then((body) => {
        if (!controller.signal.aborted) {
          applyProfile(body.data);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted || isAbortError(err)) return;
        showError(err instanceof Error ? err.message : "Could not load profile.");
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });
    return () => controller.abort();
  }, [showError]);

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
  formRef.current = form;
  const masked = meta?.maskedFields;
  const canReveal = meta?.permissions?.canRevealSensitive ?? true;
  const markRevealed = (key: string) =>
    setRevealedFields((current) => {
      const next = new Set(current);
      next.add(key);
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
      setRevealedFields((fields) => {
        if (!fields.has(maskedKey)) return fields;
        const next = new Set(fields);
        next.delete(maskedKey);
        return next;
      });
    }
  };

  const validateCurrentSection = (): boolean => {
    if (!editingSection || editingSection === "job" || editingSection === "documents") return false;
    if (editingSection === "personal") {
      if (!form.firstName?.trim()) {
        showError("Enter your first name.");
        return false;
      }
      if (!form.lastName?.trim()) {
        showError("Enter your last name.");
        return false;
      }
      const phoneError = validateMobileNumber(form.phone, countries, form.country);
      if (phoneError) {
        showError(phoneError);
        return false;
      }
      if (!form.dateOfBirth?.trim()) {
        showError("Enter your date of birth.");
        return false;
      }
      if (form.alternatePhone?.trim()) {
        const alternateError = validateMobileNumber(form.alternatePhone, countries, form.country);
        if (alternateError) {
          showError(`Alternate phone: ${alternateError}`);
          return false;
        }
      }
      if (!form.emergencyContactName?.trim()) {
        showError("Enter an emergency contact name.");
        return false;
      }
      const emergencyPhoneError = validateMobileNumber(
        form.emergencyContactPhone,
        countries,
        form.country,
      );
      if (emergencyPhoneError) {
        showError(`Emergency contact mobile: ${emergencyPhoneError}`);
        return false;
      }
      const postalError = validatePostalCode(form.postalCode, countries, form.country);
      if (postalError) {
        showError(postalError);
        return false;
      }
    }
    return true;
  };

  const handleSaveSubmit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!editingSection || editingSection === "job" || editingSection === "documents" || saving)
      return;
    if (!validateCurrentSection()) return;
    setShowSaveConfirmModal(true);
  };

  const onSave = handleSaveSubmit;

  const executeSave = async () => {
    if (!editingSection || editingSection === "job" || editingSection === "documents") return;
    const fieldValue = (formKey: string, maskedKey: string) => {
      if (fieldIsMasked(masked, maskedKey) && !revealedFields.has(maskedKey)) {
        return undefined;
      }
      const value = form[formKey] ?? "";
      if (value.includes("*")) {
        return undefined;
      }
      return value || null;
    };
    const payload =
      editingSection === "identity"
        ? {
            section: "identity" as const,
            identityDocumentType: form.identityDocumentType || null,
            identityIssuingCountry: form.identityIssuingCountry || null,
            identityExpiresOn:
              identityExpiryRule(form.identityDocumentType) === "none"
                ? null
                : form.identityExpiresOn || null,
            governmentId: fieldValue("governmentId", "profile.governmentId"),
          }
        : editingSection === "bank"
          ? {
              section: "bank" as const,
              bankAccountHolderName: form.bankAccountHolderName || null,
              bankName: form.bankName || null,
              bankCode: fieldValue("bankCode", "profile.bankCode"),
              bankBranch: form.bankBranch || null,
              bankAccountType: form.bankAccountType || null,
              bankAccountNumber: fieldValue("bankAccountNumber", "profile.bankAccountNumber"),
              taxIdentifier: fieldValue("taxIdentifier", "profile.taxIdentifier"),
              uan: fieldValue("uan", "profile.uan"),
              pfNumber: fieldValue("pfNumber", "profile.pfNumber"),
              esicNumber: fieldValue("esicNumber", "profile.esicNumber"),
            }
          : {
              section: "personal" as const,
              firstName: form.firstName,
              lastName: form.lastName,
              phone: form.phone,
              preferredName: form.preferredName || null,
              alternatePhone: form.alternatePhone || null,
              dateOfBirth: form.dateOfBirth,
              gender: form.gender || null,
              nationality: form.nationality || null,
              maritalStatus: form.maritalStatus || null,
              personalEmail: form.personalEmail || null,
              bloodGroup: form.bloodGroup || null,
              emergencyContactName: form.emergencyContactName,
              emergencyContactPhone: form.emergencyContactPhone,
              emergencyContactRelation: form.emergencyContactRelation || null,
              addressLine1: form.addressLine1 || null,
              permanentAddressLine1: form.permanentAddressLine1 || null,
              permanentAddressLine2: form.permanentAddressLine2 || null,
              permanentCity: form.permanentCity || null,
              permanentState: form.permanentState || null,
              permanentPostalCode: form.permanentPostalCode || null,
              permanentCountry: form.permanentCountry || null,
              addressLine2: form.addressLine2 || null,
              city: form.city || null,
              state: form.state || null,
              postalCode: form.postalCode || null,
              country: form.country || null,
            };
    setSaving(true);
    try {
      const body = await api<{
        success: true;
        message: string;
        data: {
          firstName?: string;
          lastName?: string;
          email?: string;
          phone?: string | null;
        };
      }>("/api/org/me/profile", {
        method: "PATCH",
        body: JSON.stringify(payload),
      });

      const token = getToken();
      const sessionUser = readUser();
      if (token && sessionUser) {
        const next = {
          ...sessionUser,
          firstName: body.data.firstName || form.firstName,
          lastName: body.data.lastName || form.lastName,
          phone: body.data.phone ?? form.phone,
        };
        saveSession(token, next);
        onUserNameChange?.(personDisplayName(next.firstName, next.lastName, orgName, next.email));
      }
      const refreshed = await api<{ success: true; data: SelfProfile }>("/api/org/me/profile");
      applyProfile(refreshed.data);
      setShowSaveConfirmModal(false);
      showSuccess(body.message || "Profile saved.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to save profile.");
    } finally {
      setSaving(false);
    }
  };

  const editingKeys = editingSection ? sectionFormKeys(editingSection, { form }) : [];
  const dirty = Boolean(editingSection) && sectionIsDirty(editingKeys, form, snapshot);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const restoreSnapshot = () => {
    const keys = editingSection ? sectionFormKeys(editingSection, { form }) : Object.keys(form);
    setForm(restoreSection(keys, form, snapshot));
    setSameAsResidential(permanentMatchesResidential(snapshot));
    setRevealedFields(new Set());
    revealedOriginals.current = {};
    setRevealEpoch((current) => current + 1);
  };

  const onCancel = () => {
    if (!editingSection) return;
    const restored = cancelSectionEdit(sectionFormKeys(editingSection, { form }), form, snapshot);
    setForm(restored.form);
    setSameAsResidential(permanentMatchesResidential(snapshot));
    setEditingSection(null);
    setRevealedFields(new Set());
    revealedOriginals.current = {};
    setRevealEpoch((current) => current + 1);
    setConfirmTarget(null);
    setShowSaveConfirmModal(false);
  };

  const requestSection = (id: string) => {
    if (id === section) return;
    const next = resolveSectionChange({
      dirty,
      discard: false,
      currentSection: section,
      nextSection: id,
    });
    if (next.blocked) {
      setConfirmTarget(id as ProfileSectionId);
      return;
    }
    clear();
    setSection(id as ProfileSectionId);
    setEditingSection(null);
    setRevealedFields(new Set());
    revealedOriginals.current = {};
    setRevealEpoch((current) => current + 1);
    setShowSaveConfirmModal(false);
  };

  const discardAndLeave = () => {
    restoreSnapshot();
    clear();
    setEditingSection(null);
    setShowSaveConfirmModal(false);
    const target = confirmTarget;
    setConfirmTarget(null);
    if (target) setSection(target);
  };

  useEffect(() => {
    if (!sameAsResidential || editingSection !== "personal") return;
    setForm((current) => copyResidentialToPermanent(current));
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

  if (loading) {
    return <LoadingMark label="Loading your profile" />;
  }

  if (!meta) {
    return (
      <div className="org-stack profile-page">
        <p className="hint">Your employee profile could not be loaded.</p>
      </div>
    );
  }

  const displayName =
    personDisplayName(meta.firstName, meta.lastName, orgName, meta.email) || meta.email;
  const jobTitle = meta.designation?.name || meta.roleName || roleName || "No job title";
  const employmentType =
    meta.employmentType && !["user", "employee"].includes(meta.employmentType.toLowerCase())
      ? meta.employmentType
      : "Not provided";
  const isOffboarding = meta.employmentStatus === "offboarding";
  const isOffboarded =
    meta.employmentStatus === "offboarded" || meta.employmentStatus === "deactivated";
  const isActive = meta.employmentStatus === "active";
  const canEditPersonal = Boolean(meta.permissions?.canEditPersonal);
  const canEditIdentity = Boolean(meta.permissions?.canEditIdentity);
  const canEditBank = Boolean(meta.permissions?.canEditBank);
  const canEditStatutory = Boolean(meta.permissions?.canEditStatutory);
  const groups = profileNavGroups({ pending: false })
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.id !== "documents"),
    }))
    .filter((group) => group.items.length > 0);
  const activeSection = section;
  const canEditActive =
    activeSection === "personal"
      ? canEditPersonal
      : activeSection === "identity"
        ? canEditIdentity
        : activeSection === "bank"
          ? canEditBank || canEditStatutory
          : false;
  const editing = editingSection === activeSection;
  const startEdit = () => {
    if (!canEditActive) return;
    setEditingSection(activeSection);
  };
  const sectionTitle =
    groups.flatMap((group) => group.items).find((item) => item.id === activeSection)?.label ||
    "Job Details";
  const completionSections = employeeCompletionSections(meta);
  const completedSectionCount = completionSections.filter((row) => row.complete).length;
  const remainingCount = Math.max(completionSections.length - completedSectionCount, 0);
  const completionPercent = completionSections.length
    ? Math.round((completedSectionCount / completionSections.length) * 100)
    : 0;
  const editor: ProfileEditor = {
    editing,
    pending: false,
    canAssignLegalEntity: false,
    joiningDateRequired: false,
    isAdmin: false,
    person: meta,
    form,
    snapshot,
    options: null,
    masked,
    canReveal,
    revealEpoch,
    sameAsResidential,
    policies: [],
    revealPath,
    readOnlyKeys: ["identityVerificationStatus", "bankVerificationStatus", "employmentStatus"],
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

  return (
    <div className="org-stack employee-view-page profile-page">
      {meta.pendingProfileChange ? (
        <Callout tone="info" title="Update pending approval">
          Your {meta.pendingProfileChange.section} update is pending approval. The current profile
          stays unchanged until an administrator approves it.
        </Callout>
      ) : null}

      <div className="employee-hero-card">
        <div className="employee-hero-main">
          <div className="employee-hero-left">
            <div className="employee-avatar-wrapper">
              <PersonAvatar
                firstName={meta.firstName}
                lastName={meta.lastName}
                email={meta.email}
                avatarUrl={meta.avatarUrl}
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
                        : meta.employmentStatus || "Active"}
                </span>
              </div>
              <p className="employee-hero-job-title">{jobTitle}</p>
              <div className="employee-preview-bar">
                <div className="preview-bar-cell">
                  <span className="preview-bar-label">Employee ID</span>
                  <span className="preview-bar-val">{meta.employeeNumber || "Not Provided"}</span>
                </div>
                <div className="preview-bar-cell">
                  <span className="preview-bar-label">Department</span>
                  <span className="preview-bar-val">{meta.department?.name || "Not Provided"}</span>
                </div>
                <div className="preview-bar-cell">
                  <span className="preview-bar-label">Work Location</span>
                  <span className="preview-bar-val">
                    {meta.primaryWorkLocation || meta.workLocation || "Not Provided"}
                  </span>
                </div>
                <div className="preview-bar-cell">
                  <span className="preview-bar-label">Type</span>
                  <span className="preview-bar-val">
                    {employmentType === "Not provided" ? "Not Provided" : employmentType}
                  </span>
                </div>
                <div className="preview-bar-cell">
                  <span className="preview-bar-label">Reports To</span>
                  <span className="preview-bar-val">{meta.reportsTo?.name || "Not Provided"}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="employee-hero-right">
            <div
              className="employee-progress-ring-box"
              style={{
                background: `conic-gradient(var(--primary) ${completionPercent * 3.6}deg, var(--line) 0deg)`,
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
                  <span className="progress-done-pill">Complete</span>
                )}
              </div>
              <div className="progress-count-sub">
                <strong>{completedSectionCount}</strong> of {completionSections.length} sections
                complete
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
                  : "All profile sections complete"}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="profile-tabs-card">
        <EmployeeProfileNav
          groups={groups}
          activeId={activeSection}
          onSelect={requestSection}
          variant="horizontal"
        />
      </div>

      <div className="employee-profile-layout is-horizontal">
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
            {activeSection === "identity" || activeSection === "bank" || canEditActive ? (
              <div className="employee-profile-panel-head">
                {activeSection === "identity" ? (
                  <h2>Identity Details</h2>
                ) : activeSection === "bank" ? (
                  <h2>Bank &amp; Statutory</h2>
                ) : (
                  <div />
                )}
                <div className="employee-profile-panel-actions">
                  {canEditActive && !editing ? (
                    <button type="button" className="profile-panel-btn-edit" onClick={startEdit}>
                      <Pencil size={15} aria-hidden />
                      <span>Edit</span>
                    </button>
                  ) : null}
                  {canEditActive && editing ? (
                    <>
                      <button
                        type="button"
                        className="profile-panel-btn-edit"
                        onClick={onCancel}
                        disabled={saving}
                      >
                        <Pencil size={15} aria-hidden />
                        <span>Edit</span>
                      </button>
                      <button type="submit" className="profile-panel-btn-save" disabled={saving}>
                        {saving ? "Saving…" : "Save Changes"}
                      </button>
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
            <div className="employee-profile-scroll">
              <EmployeeProfileFields section={activeSection} editor={editor} />
              {activeSection === "identity" ? (
                <OrgIdentityDocuments
                  endpoint="/api/org/me/profile/identity-documents"
                  canEdit={canEditIdentity}
                  editing={editing}
                  initialRows={identityDocuments}
                  onLoaded={setIdentityDocuments}
                  profileValues={{
                    documentType: form.identityDocumentType,
                    documentNumber: form.governmentId,
                    issuingCountry: form.identityIssuingCountry,
                    expiresOn: form.identityExpiresOn,
                  }}
                  onChanged={() => void refreshIdentitySection()}
                />
              ) : null}
              {activeSection === "bank" ? (
                <div className="employee-profile-documents">
                  <OrgNamedDocuments
                    endpoint="/api/org/me/profile/documents"
                    canEdit={canEditBank || canEditStatutory}
                    documentType="bank_statutory"
                    includeTypes={["bank_statutory", "tax_form"]}
                    initialDocuments={profileDocuments}
                    onLoaded={setProfileDocuments}
                    title="Related Documents"
                    hint="Add bank or social security documents with a name and a file."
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
        </section>

        {isEmployed ? (
          activeSection === "job" ? (
            <>
              {activeExitCase ? (
                <div className="profile-exit-card">
                  <div className="profile-exit-card-header">
                    <h3 className="profile-exit-title">Notice Period request</h3>
                    <p className="profile-exit-subtitle">
                      Track the status of your exit request and complete pending handover
                      activities.
                    </p>
                  </div>
                  <div className="profile-exit-status-box">
                    <div className="profile-exit-status-left">
                      <div className="profile-exit-doc-icon" aria-hidden>
                        <FileText size={22} />
                      </div>
                      <div className="profile-exit-status-content">
                        <h4 className="profile-exit-request-title">Notice Period request</h4>
                        <p className="profile-exit-request-desc">
                          Your exit request has been submitted and is awaiting approval.
                        </p>
                        <div className="profile-exit-meta-grid">
                          <div className="profile-exit-meta-cell">
                            <span className="profile-exit-meta-label">Request ID</span>
                            <span className="profile-exit-meta-value">
                              {formatRequestId(activeExitCase.id)}
                            </span>
                          </div>
                          <div className="profile-exit-meta-cell">
                            <span className="profile-exit-meta-label">
                              Requested Last Working Date
                            </span>
                            <span className="profile-exit-meta-value">
                              {formatExitDate(activeExitCase.lastWorkingDay)}
                            </span>
                          </div>
                          <div className="profile-exit-meta-cell">
                            <span className="profile-exit-meta-label">Submitted on</span>
                            <span className="profile-exit-meta-value">
                              {formatExitDate(activeExitCase.createdAt)}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="profile-exit-status-right">
                      <span className="profile-exit-badge-pending">
                        {formatExitStatusLabel(activeExitCase.status)}
                      </span>
                      <Link to={orgPath(slug, "exit")} className="profile-exit-details-btn">
                        View Details &rarr;
                      </Link>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="profile-exit-card profile-exit-initial-card">
                  <div>
                    <h3 className="profile-exit-title">Notice Period request</h3>
                    <p className="profile-exit-subtitle">
                      Propose the date you want to start serving your notice period, and track the
                      request here.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void openExitModal()}
                    className="profile-exit-action-btn is-notice"
                  >
                    <Send size={15} />
                    Notice Period request
                  </button>
                </div>
              )}

              {showExitModal && (
                <div
                  className="profile-exit-modal-overlay"
                  role="presentation"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) setShowExitModal(false);
                  }}
                >
                  <div
                    className="profile-exit-modal-card"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="profile-exit-modal-title"
                  >
                    <div className="profile-exit-modal-head">
                      <div className="profile-exit-modal-title-row">
                        <h2 id="profile-exit-modal-title" className="profile-exit-modal-title">
                          Notice period request
                        </h2>
                        <button
                          type="button"
                          className="profile-exit-modal-close"
                          aria-label="Close"
                          onClick={() => setShowExitModal(false)}
                        >
                          <X size={20} />
                        </button>
                      </div>
                      <p className="profile-exit-modal-subtitle">
                        Please provide proposed dates and handover information.
                      </p>
                    </div>

                    <form onSubmit={handleExitSubmit} className="profile-exit-modal-form">
                      <div className="profile-exit-form-group">
                        <label htmlFor="exit-lwd" className="profile-exit-label">
                          Notice start date <span className="profile-exit-req">*</span>
                        </label>
                        <input
                          id="exit-lwd"
                          type="date"
                          required
                          value={proposedLwd}
                          onChange={(e) => setProposedLwd(e.target.value)}
                          className="profile-exit-input"
                        />
                        <span className="profile-exit-help">
                          Choose the date you want to start serving notice.
                          {proposedLwd && noticeDays
                            ? ` Your last working day will be ${formatDmy(addNoticeDays(proposedLwd, noticeDays))}.`
                            : ""}
                        </span>
                      </div>

                      <div className="profile-exit-form-group">
                        <label htmlFor="exit-reason" className="profile-exit-label">
                          Reason for Leaving <span className="profile-exit-req">*</span>
                        </label>
                        <Select
                          id="exit-reason"
                          required
                          value={exitReason}
                          onChange={(nextValue) => setExitReason(nextValue)}
                          options={[
                            { value: "", label: "Select option..." },
                            { value: "Better Opportunity", label: "Better Opportunity" },
                            { value: "Career Change", label: "Career Change" },
                            { value: "Relocation", label: "Relocation" },
                            {
                              value: "Personal / Family Reasons",
                              label: "Personal / Family Reasons",
                            },
                            { value: "Higher Education", label: "Higher Education" },
                            { value: "Health Reasons", label: "Health Reasons" },
                            { value: "Other", label: "Other" },
                          ]}
                        />
                        <span className="profile-exit-help">
                          Please select the primary reason for leaving.
                        </span>
                      </div>

                      <div className="profile-exit-form-group">
                        <label htmlFor="exit-personal-email" className="profile-exit-label">
                          Personal Email Address
                        </label>
                        <input
                          id="exit-personal-email"
                          type="email"
                          value={personalEmail}
                          onChange={(e) => setPersonalEmail(e.target.value)}
                          placeholder="Enter personal email address..."
                          className="profile-exit-input"
                        />
                        <span className="profile-exit-help">
                          We will use this email for further communication after your exit.
                        </span>
                      </div>

                      <div className="profile-exit-form-group">
                        <label htmlFor="exit-contact-number" className="profile-exit-label">
                          Personal Contact Number
                        </label>
                        <input
                          id="exit-contact-number"
                          type="tel"
                          value={contactNumber}
                          onChange={(e) => setContactNumber(e.target.value)}
                          placeholder="Enter personal contact number..."
                          className="profile-exit-input"
                        />
                        <span className="profile-exit-help">
                          Please provide an alternate contact number.
                        </span>
                      </div>

                      <div className="profile-exit-form-group">
                        <label htmlFor="exit-resignation-letter" className="profile-exit-label">
                          Resignation Letter / Supporting Document
                        </label>
                        <div className="myreim-upload-box">
                          {resignationFile ? (
                            <div className="myreim-file-chosen">
                              <Paperclip size={15} aria-hidden />
                              <span className="myreim-filename" title={resignationFile.name}>
                                {resignationFile.name}
                              </span>
                              <button
                                type="button"
                                className="myreim-link-btn"
                                onClick={() => {
                                  const url = URL.createObjectURL(resignationFile);
                                  window.open(url, "_blank", "noopener");
                                  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
                                }}
                              >
                                <Eye size={14} aria-hidden /> Preview
                              </button>
                              <button
                                type="button"
                                className="myreim-link-btn is-danger"
                                onClick={() => setResignationFile(null)}
                              >
                                <Trash2 size={14} aria-hidden /> Delete
                              </button>
                            </div>
                          ) : (
                            <label className="myreim-choose-btn" htmlFor="exit-resignation-letter">
                              <Paperclip size={15} aria-hidden />
                              Choose file
                              <input
                                id="exit-resignation-letter"
                                type="file"
                                hidden
                                accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png"
                                onChange={(e) => {
                                  const file = e.target.files?.[0] ?? null;
                                  if (file && file.size > 10 * 1024 * 1024) {
                                    showError("File must be 10 MB or smaller.");
                                    e.target.value = "";
                                    return;
                                  }
                                  setResignationFile(file);
                                  e.target.value = "";
                                }}
                              />
                            </label>
                          )}
                          <span className="myreim-upload-right">
                            <Info size={14} aria-hidden />
                            Optional · PDF, DOCX, JPG, PNG · Max 10 MB
                          </span>
                        </div>
                      </div>

                      <div className="profile-exit-modal-actions">
                        <button
                          type="button"
                          className="profile-exit-btn-cancel"
                          onClick={() => setShowExitModal(false)}
                          disabled={exitSubmitting}
                        >
                          Back to profile
                        </button>
                        <button
                          type="submit"
                          className="profile-exit-btn-submit"
                          disabled={exitSubmitting}
                        >
                          {exitSubmitting ? "Submitting..." : "Submit"}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>
              )}
            </>
          ) : null
        ) : showNonEmployeeOnboarding({ isEmployed, canManageOnboarding }) ? (
          <NonEmployeeOnboardingCard to={`${orgPath(slug, "people")}?roster=onboarding`} />
        ) : null}
      </div>

      {confirmTarget ? (
        <div className="guide-overlay" role="presentation">
          <div
            className="guide-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-discard-title"
          >
            <div className="guide-modal-head">
              <h2 id="profile-discard-title">Unsaved changes</h2>
            </div>
            <p>You have unsaved profile changes. Are you sure you want to discard them?</p>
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

      {showSaveConfirmModal ? (
        <div
          className="profile-save-modal-overlay"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget && !saving) setShowSaveConfirmModal(false);
          }}
        >
          <div
            ref={saveModalRef}
            className="profile-save-modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-save-confirm-title"
            tabIndex={-1}
          >
            <button
              type="button"
              className="profile-save-modal-close"
              aria-label="Close"
              onClick={() => setShowSaveConfirmModal(false)}
              disabled={saving}
            >
              <X size={18} />
            </button>

            <div className="profile-save-modal-badge" aria-hidden>
              <Info size={22} />
            </div>

            <h3 id="profile-save-confirm-title" className="profile-save-modal-title">
              Are you sure you want to save changes
            </h3>

            <div className="profile-save-modal-actions">
              <button
                type="button"
                className="profile-save-modal-btn-cancel"
                onClick={() => setShowSaveConfirmModal(false)}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="profile-save-modal-btn-confirm"
                onClick={() => void executeSave()}
                disabled={saving}
              >
                {saving ? "Saving…" : "Save changes"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
