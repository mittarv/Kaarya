import Select from "../ui/Select";
import { Link } from "react-router-dom";
import { formatDmy } from "../lib/dates";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { FileText, Send, X } from "lucide-react";
import { EXIT_TYPE_LABELS, REQUEST_VOLUNTARY_EXIT_LABEL } from "../lib/exit-pipeline";
import { api } from "../lib/api";
import { subscribeProfileLiveUpdates } from "../lib/profile-live-sync";
import { readUser, saveSession, getToken, orgSlugFromUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { personDisplayName } from "../lib/display-name";
import { orgPath } from "../lib/paths";
import { copyResidentialToPermanent, permanentMatchesResidential } from "../lib/same-address";
import { isDialCodeOnlyPhone } from "../lib/country-options";
import { employeeCompletionSections } from "../lib/employee-profile-completion";
import {
  approvedDocumentIdsForSection,
  documentSectionStatusBadges,
  fieldChangeHighlightStatus,
  mergePendingDocumentBadges,
  profileNavGroups,
  sectionFormKeys,
  customFieldPatch,
  validateProfileSection,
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
  EmployeeProfileHero,
  EmployeeProfileNav,
  NonEmployeeOnboardingCard,
  ProfilePanelHead,
  ProfileSaveConfirmModal,
  showNonEmployeeOnboarding,
} from "../ui/EmployeeProfileChrome";
import EmployeeProfileFields, { type ProfileEditor } from "../ui/EmployeeProfileFields";
import { sensitiveEditSurvivesHide } from "../ui/sensitive-field-display";
import {
  identityExpiryRule,
  resolveIdentityDocumentTypeValue,
  splitIdentityDocumentType,
} from "../lib/profile-display";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import type { EmployeeDocument, EmployeeDocumentType, ExitCase, PersonRecord } from "../lib/types";
import Button from "../ui/Button";
import { isAbortError } from "../ui/DocumentLoadError";
import FilePicker from "../ui/FilePicker";
import LoadingMark from "../ui/LoadingMark";
import OrgIdentityDocuments, { type IdentityDocument } from "../ui/OrgIdentityDocuments";
import OrgNamedDocuments, { type OrgNamedDocumentsHandle } from "../ui/OrgNamedDocuments";
import { fieldIsMasked } from "../ui/SensitiveField";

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
  pendingProfileChanges?: Array<{
    id: string;
    section: string;
    createdAt: string;
  }>;
};

type ProfileChangeStatusItem = NonNullable<PersonRecord["profileChangeStatuses"]>[number];

const buildProfileFormValues = (data: SelfProfile): Record<string, string> => ({
  email: data.email || "",
  firstName: data.firstName || "",
  lastName: data.lastName || "",
  phone: data.phone || data.profile.phone || "",
  employeeNumber: data.employeeNumber || "",
  departmentId: data.departmentId || "",
  designationId: data.designationId || "",
  businessUnitId: data.businessUnitId
    ? data.businessUnitId
    : data.businessUnitCustom
      ? "__other__"
      : "",
  businessUnitCustom: data.businessUnitCustom || "",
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
  ...splitIdentityDocumentType(data.profile.identityDocumentType),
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
  ...Object.fromEntries(
    (data.customFieldLayout ?? []).map((row) => [
      `custom:${row.fieldKey}`,
      data.customFields?.[row.fieldKey] ?? "",
    ]),
  ),
});

const sameFormRecord = (a: Record<string, string>, b: Record<string, string>) => {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (a[key] !== b[key]) return false;
  }
  return true;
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
  const [form, setForm] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState<SelfProfile | null>(null);
  const [identityDocuments, setIdentityDocuments] = useState<IdentityDocument[] | null>(null);
  const [profileDocuments, setProfileDocuments] = useState<EmployeeDocument[] | null>(null);
  const [hasPendingUploadFiles, setHasPendingUploadFiles] = useState(false);
  const namedDocsRef = useRef<OrgNamedDocumentsHandle>(null);
  const [section, setSection] = useState<ProfileSectionId>("job");
  const [editingSection, setEditingSection] = useState<ProfileSectionId | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<ProfileSectionId | null>(null);
  const [sameAsResidential, setSameAsResidential] = useState(false);
  const [revealEpoch, setRevealEpoch] = useState(0);
  const revealedOriginals = useRef<Record<string, string>>({});
  const formRef = useRef<Record<string, string>>({});
  const snapshotRef = useRef<Record<string, string>>({});
  const sectionRef = useRef<ProfileSectionId>("job");
  const editingSectionRef = useRef<ProfileSectionId | null>(null);
  const savingRef = useRef(false);
  const loadingRef = useRef(true);
  const dirtyRef = useRef(false);
  const refreshInFlightRef = useRef(false);
  const queuedForceRefreshRef = useRef(false);
  const [revealedFields, setRevealedFields] = useState<Set<string>>(new Set());
  const autoAckPostedRef = useRef<Set<string>>(new Set());
  const confirmedAckIdsRef = useRef<Set<string>>(new Set());
  const displayingDecidedIdsRef = useRef<Set<string>>(new Set());
  const pendingDismissIdsRef = useRef<Set<string>>(new Set());
  const viewedDecidedRef = useRef<Set<string>>(new Set());
  const dismissedIdsRef = useRef<Set<string>>(new Set());
  const ackRetryTimersRef = useRef<Map<string, number>>(new Map());
  const ackViewTimersRef = useRef<Map<string, number>>(new Map());
  const lastFocusRefreshRef = useRef(0);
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
              : "The voluntary exit request was submitted, but the document could not be uploaded.";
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
      showError(
        err instanceof Error ? err.message : "Could not submit the voluntary exit request.",
      );
    } finally {
      setExitSubmitting(false);
    }
  };

  const mergeDismissedStatuses = useCallback((data: SelfProfile): SelfProfile => {
    const hidden = dismissedIdsRef.current;
    const showing = displayingDecidedIdsRef.current;
    if ((hidden.size === 0 && showing.size === 0) || !data.profileChangeStatuses?.length) {
      return data;
    }
    return {
      ...data,
      profileChangeStatuses: data.profileChangeStatuses.map((item) => {
        if (hidden.has(item.id)) return { ...item, acknowledged: true };
        if (showing.has(item.id)) return { ...item, acknowledged: false };
        return item;
      }),
    };
  }, []);

  const applyProfile = useCallback(
    (data: SelfProfile, options?: { background?: boolean }) => {
      const next = buildProfileFormValues(data);
      const prevSnapshot = snapshotRef.current;
      const snapshotChanged = !sameFormRecord(prevSnapshot, next);
      setMeta(mergeDismissedStatuses(data));
      setProfileDocuments(data.documents ?? null);
      if (!options?.background) {
        snapshotRef.current = next;
        setForm(next);
        setSnapshot(next);
        setSameAsResidential(permanentMatchesResidential(next));
        setEditingSection(null);
        setRevealedFields(new Set());
        setRevealEpoch((current) => current + 1);
        revealedOriginals.current = {};
        return;
      }

      if (editingSectionRef.current) {
        snapshotRef.current = next;
        setSnapshot(next);
        setForm((current) => {
          if (!dirtyRef.current) return next;
          const merged = { ...current };
          for (const [key, value] of Object.entries(next)) {
            if ((current[key] ?? "") === (prevSnapshot[key] ?? "")) {
              merged[key] = value;
            }
          }
          return merged;
        });
        if (!dirtyRef.current) {
          setSameAsResidential(permanentMatchesResidential(next));
          const hasNewDecision = Boolean(
            data.profileChangeStatuses?.some(
              (item) =>
                item.tabSection === sectionRef.current &&
                (item.status === "approved" || item.status === "rejected") &&
                !item.acknowledged &&
                !dismissedIdsRef.current.has(item.id),
            ),
          );
          if (hasNewDecision) {
            setEditingSection(null);
          }
        }
        return;
      }

      if (snapshotChanged) {
        snapshotRef.current = next;
        setForm(next);
        setSnapshot(next);
        setSameAsResidential(permanentMatchesResidential(next));
        setRevealedFields(new Set());
        setRevealEpoch((current) => current + 1);
        revealedOriginals.current = {};
      }
    },
    [mergeDismissedStatuses],
  );

  const refreshDocumentsAndStatuses = useCallback(async () => {
    try {
      const body = await api<{ success: true; data: SelfProfile }>("/api/org/me/profile");
      const data = body.data;
      setMeta(mergeDismissedStatuses(data));
      setProfileDocuments(data.documents ?? null);
      if (!editingSectionRef.current) {
        applyProfile(data, { background: true });
      }
    } catch {
      // Background document status sync is best-effort
    }
  }, [applyProfile, mergeDismissedStatuses]);

  const refreshIdentitySection = async () => {
    const body = await api<{ success: true; data: SelfProfile }>("/api/org/me/profile");
    const data = body.data;
    const identityFields: Record<string, string> = {
      ...splitIdentityDocumentType(data.profile.identityDocumentType),
      identityIssuingCountry: data.profile.identityIssuingCountry || "",
      identityExpiresOn: data.profile.identityExpiresOn?.slice(0, 10) || "",
      identityVerificationStatus: data.profile.identityVerificationStatus || "",
      governmentId: data.profile.governmentId || "",
    };
    const prevSnapshot = snapshotRef.current;
    const nextSnapshot = { ...prevSnapshot, ...identityFields };
    snapshotRef.current = nextSnapshot;
    setMeta(mergeDismissedStatuses(data));
    setProfileDocuments(data.documents ?? null);
    setSnapshot(nextSnapshot);
    setForm((current) => {
      const updated = { ...current };
      for (const [key, value] of Object.entries(identityFields)) {
        if ((current[key] ?? "") === (prevSnapshot[key] ?? "")) {
          updated[key] = value;
        }
      }
      return updated;
    });
  };

  const refreshLatestProfile = useCallback(
    async (options?: { targetSection?: ProfileSectionId; force?: boolean }) => {
      if (savingRef.current || loadingRef.current) {
        return;
      }
      if (!options?.force && document.visibilityState === "hidden") {
        return;
      }
      if (refreshInFlightRef.current) {
        if (options?.force) {
          queuedForceRefreshRef.current = true;
        }
        return;
      }
      const activeTab = options?.targetSection ?? sectionRef.current;
      refreshInFlightRef.current = true;
      try {
        if (activeTab === "identity") {
          const [profileBody, identityBody] = await Promise.all([
            api<{ success: true; data: SelfProfile }>("/api/org/me/profile"),
            api<{ success: true; data: IdentityDocument[] }>(
              "/api/org/me/profile/identity-documents",
            ),
          ]);
          applyProfile(profileBody.data, { background: true });
          setIdentityDocuments(identityBody.data || []);
        } else {
          const profileBody = await api<{ success: true; data: SelfProfile }>(
            "/api/org/me/profile",
          );
          applyProfile(profileBody.data, { background: true });
          // Clear off-tab identity cache so navigating back to Identity always loads fresh DB rows
          setIdentityDocuments(null);
        }
      } catch {
        // Ignore transient background refresh failures
      } finally {
        refreshInFlightRef.current = false;
        if (queuedForceRefreshRef.current) {
          queuedForceRefreshRef.current = false;
          void refreshLatestProfile({ force: true });
        }
      }
    },
    [applyProfile],
  );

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
  }, [applyProfile, showError]);

  const hasPendingApprovals = Boolean(
    meta?.profileChangeStatuses?.some((item) => item.status === "pending") ||
    meta?.pendingProfileChanges?.length ||
    meta?.pendingProfileChange ||
    profileDocuments?.some((doc) => doc.verificationStatus === "pending") ||
    identityDocuments?.some(
      (doc) => (doc.verificationStatus ?? doc.file?.verificationStatus) === "pending",
    ) ||
    meta?.profile?.identityVerificationStatus === "pending",
  );

  useEffect(() => {
    const refreshOnFocus = () => {
      if (document.visibilityState === "hidden" || saving || loading) return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 300) return;
      lastFocusRefreshRef.current = now;
      void refreshLatestProfile({ force: true });
    };
    window.addEventListener("focus", refreshOnFocus);
    document.addEventListener("visibilitychange", refreshOnFocus);
    if (!isEmployed || saving || loading) {
      return () => {
        window.removeEventListener("focus", refreshOnFocus);
        document.removeEventListener("visibilitychange", refreshOnFocus);
      };
    }
    const streamController = new AbortController();
    const unsubscribeLive = subscribeProfileLiveUpdates({
      eventsPath: "/api/org/me/profile/events",
      userId: meta?.id,
      membershipId: meta?.membershipId,
      onUpdate: () => {
        lastFocusRefreshRef.current = Date.now();
        void refreshLatestProfile({ force: true });
      },
      signal: streamController.signal,
    });
    const intervalMs = hasPendingApprovals ? 1500 : 6000;
    const intervalId = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      lastFocusRefreshRef.current = Date.now();
      void refreshLatestProfile();
    }, intervalMs);
    return () => {
      window.removeEventListener("focus", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
      window.clearInterval(intervalId);
      streamController.abort();
      unsubscribeLive();
    };
  }, [
    saving,
    loading,
    isEmployed,
    hasPendingApprovals,
    meta?.id,
    meta?.membershipId,
    refreshLatestProfile,
  ]);

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
  formRef.current = form;
  snapshotRef.current = snapshot;
  sectionRef.current = section;
  editingSectionRef.current = editingSection;
  savingRef.current = saving;
  loadingRef.current = loading;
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
      if (form.alternatePhone?.trim() && !isDialCodeOnlyPhone(form.alternatePhone)) {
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
    if (editingSection === "identity" || editingSection === "bank") {
      const problem = validateProfileSection(editingSection, form, snapshot, {
        pending: false,
        isAdmin: false,
        joiningDateRequired: false,
      });
      if (problem) {
        showError(problem);
        return false;
      }
      if (editingSection === "bank") {
        const docsProblem = namedDocsRef.current?.validateRequired();
        if (docsProblem) {
          showError(docsProblem);
          return false;
        }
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
    let uploadedDocs = false;
    if (editingSection === "bank" && namedDocsRef.current?.hasPendingFiles()) {
      setSaving(true);
      try {
        const uploaded = await namedDocsRef.current.uploadPending();
        if (!uploaded) {
          setShowSaveConfirmModal(false);
          return;
        }
        uploadedDocs = true;
      } finally {
        setSaving(false);
      }
    }
    const textDirty = sectionIsDirty(sectionFormKeys(editingSection, { form }), form, snapshot);
    if (editingSection === "bank" && uploadedDocs && !textDirty) {
      setSaving(true);
      try {
        const refreshed = await api<{ success: true; data: SelfProfile }>("/api/org/me/profile");
        applyProfile(refreshed.data);
        setShowSaveConfirmModal(false);
        showSuccess("Documents uploaded for admin approval.");
      } catch (err) {
        showError(err instanceof Error ? err.message : "Failed to save profile.");
      } finally {
        setSaving(false);
      }
      return;
    }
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
            identityDocumentType: resolveIdentityDocumentTypeValue(
              form.identityDocumentType,
              form.identityDocumentOtherType,
            ),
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
              alternatePhone:
                !form.alternatePhone?.trim() || isDialCodeOnlyPhone(form.alternatePhone)
                  ? null
                  : form.alternatePhone,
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
    const customFields = customFieldPatch(
      editingSection,
      form,
      { maskedFields: masked, revealed: revealedFields, layout: meta?.customFieldLayout },
      true,
    );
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
          pendingApproval?: boolean;
          pendingCancelled?: boolean;
        };
      }>("/api/org/me/profile", {
        method: "PATCH",
        body: JSON.stringify(customFields ? { ...payload, customFields } : payload),
      });

      const token = getToken();
      const sessionUser = readUser();
      if (token && sessionUser && !body.data.pendingApproval && !body.data.pendingCancelled) {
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

  const editingKeys = editingSection
    ? sectionFormKeys(editingSection, { form, layout: meta?.customFieldLayout })
    : [];
  const dirty =
    Boolean(editingSection) &&
    (sectionIsDirty(editingKeys, form, snapshot) ||
      (editingSection === "bank" && hasPendingUploadFiles));
  dirtyRef.current = dirty;

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const restoreSnapshot = () => {
    const keys = editingSection
      ? sectionFormKeys(editingSection, { form, layout: meta?.customFieldLayout })
      : Object.keys(form);
    setForm(restoreSection(keys, form, snapshot));
    setSameAsResidential(permanentMatchesResidential(snapshot));
    setRevealedFields(new Set());
    revealedOriginals.current = {};
    setRevealEpoch((current) => current + 1);
  };

  const onCancel = () => {
    if (!editingSection) return;
    const restored = cancelSectionEdit(
      sectionFormKeys(editingSection, { form, layout: meta?.customFieldLayout }),
      form,
      snapshot,
    );
    setForm(restored.form);
    setSameAsResidential(permanentMatchesResidential(snapshot));
    setEditingSection(null);
    setRevealedFields(new Set());
    revealedOriginals.current = {};
    setRevealEpoch((current) => current + 1);
    setConfirmTarget(null);
    setShowSaveConfirmModal(false);
  };

  const dismissDecidedStatusIds = useCallback((ids: ReadonlySet<string>) => {
    if (ids.size === 0) return;
    const readyToDismiss = new Set<string>();
    for (const id of ids) {
      if (!confirmedAckIdsRef.current.has(id)) {
        pendingDismissIdsRef.current.add(id);
        continue;
      }
      readyToDismiss.add(id);
      dismissedIdsRef.current.add(id);
      displayingDecidedIdsRef.current.delete(id);
      pendingDismissIdsRef.current.delete(id);
      viewedDecidedRef.current.delete(id);
      const viewTimer = ackViewTimersRef.current.get(id);
      if (viewTimer !== undefined) {
        window.clearTimeout(viewTimer);
        ackViewTimersRef.current.delete(id);
      }
    }
    if (readyToDismiss.size === 0) return;
    setMeta((current) =>
      current?.profileChangeStatuses
        ? {
            ...current,
            profileChangeStatuses: current.profileChangeStatuses.map((item) =>
              readyToDismiss.has(item.id) ? { ...item, acknowledged: true } : item,
            ),
          }
        : current,
    );
  }, []);

  const postAcknowledge = useCallback(
    (requestId: string, attempt = 0) => {
      if (confirmedAckIdsRef.current.has(requestId) || autoAckPostedRef.current.has(requestId)) {
        return;
      }
      autoAckPostedRef.current.add(requestId);
      void api<{
        success: true;
        data?: { profileChangeStatuses?: SelfProfile["profileChangeStatuses"] };
      }>(`/api/org/me/profile/changes/${encodeURIComponent(requestId)}/acknowledge`, {
        method: "POST",
        keepalive: true,
      })
        .then(() => {
          confirmedAckIdsRef.current.add(requestId);
          const retryTimer = ackRetryTimersRef.current.get(requestId);
          if (retryTimer !== undefined) {
            window.clearTimeout(retryTimer);
            ackRetryTimersRef.current.delete(requestId);
          }
          if (pendingDismissIdsRef.current.has(requestId)) {
            dismissDecidedStatusIds(new Set([requestId]));
          }
        })
        .catch(() => {
          autoAckPostedRef.current.delete(requestId);
          if (attempt < 3) {
            const existingTimer = ackRetryTimersRef.current.get(requestId);
            if (existingTimer !== undefined) window.clearTimeout(existingTimer);
            const retryTimer = window.setTimeout(
              () => {
                ackRetryTimersRef.current.delete(requestId);
                postAcknowledge(requestId, attempt + 1);
              },
              1500 * (attempt + 1),
            );
            ackRetryTimersRef.current.set(requestId, retryTimer);
            return;
          }
          displayingDecidedIdsRef.current.delete(requestId);
          pendingDismissIdsRef.current.delete(requestId);
          const viewTimer = ackViewTimersRef.current.get(requestId);
          if (viewTimer !== undefined) {
            window.clearTimeout(viewTimer);
            ackViewTimersRef.current.delete(requestId);
          }
          showError("Could not confirm profile update notice. Refresh to try again.");
        });
    },
    [dismissDecidedStatusIds, showError],
  );

  const flushViewedDecidedStatuses = useCallback(() => {
    if (viewedDecidedRef.current.size === 0) return;
    const ids = new Set(viewedDecidedRef.current);
    for (const id of ids) {
      const viewTimer = ackViewTimersRef.current.get(id);
      if (viewTimer !== undefined) {
        window.clearTimeout(viewTimer);
        ackViewTimersRef.current.delete(id);
      }
      postAcknowledge(id);
    }
    dismissDecidedStatusIds(ids);
  }, [dismissDecidedStatusIds, postAcknowledge]);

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
    const nextSection = id as ProfileSectionId;
    clear();
    flushViewedDecidedStatuses();
    setSection(nextSection);
    setEditingSection(null);
    setRevealedFields(new Set());
    revealedOriginals.current = {};
    setRevealEpoch((current) => current + 1);
    setShowSaveConfirmModal(false);
    lastFocusRefreshRef.current = 0;
    void refreshLatestProfile({ targetSection: nextSection, force: true });
  };

  const discardAndLeave = () => {
    restoreSnapshot();
    clear();
    flushViewedDecidedStatuses();
    setEditingSection(null);
    setShowSaveConfirmModal(false);
    const target = confirmTarget;
    setConfirmTarget(null);
    if (target) {
      setSection(target);
      lastFocusRefreshRef.current = 0;
      void refreshLatestProfile({ targetSection: target, force: true });
    }
  };

  useEffect(() => {
    const decidedItems: ProfileChangeStatusItem[] = (meta?.profileChangeStatuses ?? []).filter(
      (item) =>
        item.tabSection === section &&
        (item.status === "approved" || item.status === "rejected") &&
        !item.acknowledged,
    );
    if (decidedItems.length === 0) return;

    const alreadyDismissed = new Set<string>();
    const activeIds: string[] = [];
    for (const statusItem of decidedItems) {
      if (dismissedIdsRef.current.has(statusItem.id)) {
        alreadyDismissed.add(statusItem.id);
        continue;
      }
      displayingDecidedIdsRef.current.add(statusItem.id);
      viewedDecidedRef.current.add(statusItem.id);
      activeIds.push(statusItem.id);
    }
    if (alreadyDismissed.size > 0) {
      dismissDecidedStatusIds(alreadyDismissed);
    }
    if (activeIds.length === 0) return;

    // Keep the badge + highlights visible throughout the user's active visit on this section
    // (never dropping them on a short timer), and persist view-once acknowledgement on the server
    // once this tab is actually visible and focused so reloading or revisiting clears it cleanly.
    const scheduleVisibleAck = () => {
      const focused =
        document.visibilityState === "visible" &&
        (typeof document.hasFocus !== "function" || document.hasFocus());
      if (!focused) return;
      for (const statusId of activeIds) {
        if (
          confirmedAckIdsRef.current.has(statusId) ||
          autoAckPostedRef.current.has(statusId) ||
          ackViewTimersRef.current.has(statusId)
        ) {
          continue;
        }
        const timer = window.setTimeout(() => {
          ackViewTimersRef.current.delete(statusId);
          if (sectionRef.current === section) {
            postAcknowledge(statusId);
          }
        }, 800);
        ackViewTimersRef.current.set(statusId, timer);
      }
    };

    scheduleVisibleAck();
    window.addEventListener("focus", scheduleVisibleAck);
    document.addEventListener("visibilitychange", scheduleVisibleAck);
    return () => {
      window.removeEventListener("focus", scheduleVisibleAck);
      document.removeEventListener("visibilitychange", scheduleVisibleAck);
    };
  }, [meta?.profileChangeStatuses, section, postAcknowledge, dismissDecidedStatusIds]);

  useEffect(() => {
    const flushPendingAckOnLeave = () => {
      for (const timer of ackViewTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      ackViewTimersRef.current.clear();
      for (const id of viewedDecidedRef.current) {
        postAcknowledge(id);
      }
    };
    window.addEventListener("pagehide", flushPendingAckOnLeave);
    return () => {
      window.removeEventListener("pagehide", flushPendingAckOnLeave);
      for (const timer of ackRetryTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      ackRetryTimersRef.current.clear();
      for (const timer of ackViewTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      ackViewTimersRef.current.clear();
    };
  }, [postAcknowledge]);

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
    flushViewedDecidedStatuses();
    setEditingSection(activeSection);
  };
  const sectionTitle =
    groups.flatMap((group) => group.items).find((item) => item.id === activeSection)?.label ||
    "Job Details";
  const sectionPendingBadges = mergePendingDocumentBadges(
    meta.profileChangeStatuses,
    activeSection,
    {
      documents: profileDocuments,
      identityDocuments,
      identityVerificationStatus: meta.profile.identityVerificationStatus,
      fallbackPendingChanges:
        meta.pendingProfileChanges ??
        (meta.pendingProfileChange ? [meta.pendingProfileChange] : []),
    },
  );
  const relatedDocumentBadges = documentSectionStatusBadges(
    meta.profileChangeStatuses,
    activeSection,
    {
      documents: profileDocuments,
      identityDocuments,
      identityVerificationStatus: meta.profile.identityVerificationStatus,
    },
  );
  const approvedDocumentIds = approvedDocumentIdsForSection(
    meta.profileChangeStatuses,
    activeSection,
  );
  const completionSections = employeeCompletionSections(meta);
  const editor: ProfileEditor = {
    editing,
    pending: false,
    canAssignLegalEntity: false,
    joiningDateRequired: false,
    isAdmin: false,
    selfView: true,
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
    selfService: true,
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
      fieldChangeHighlightStatus(meta.profileChangeStatuses, activeSection, formKey, form),
  };

  return (
    <div className="org-stack employee-view-page profile-page">
      <EmployeeProfileHero
        firstName={meta.firstName}
        lastName={meta.lastName}
        email={meta.email}
        avatarUrl={meta.avatarUrl}
        displayName={displayName}
        jobTitle={jobTitle}
        employmentStatus={meta.employmentStatus}
        employeeNumber={meta.employeeNumber}
        departmentName={meta.department?.name}
        workLocation={meta.primaryWorkLocation || meta.workLocation}
        employmentType={meta.employmentType}
        reportsToName={meta.reportsTo?.name}
        completionSections={completionSections}
      />

      <div className="profile-tabs-card">
        <EmployeeProfileNav
          groups={groups.map((group) =>
            Object.assign({}, group, {
              items: group.items.filter((item) => item.id !== "documents"),
            }),
          )}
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
            {activeSection !== "bank" ? (
              <ProfilePanelHead
                activeSection={activeSection}
                canEdit={canEditActive}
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
                      canEdit={canEditActive}
                      editing={editing}
                      saving={saving}
                      pendingBadges={sectionPendingBadges}
                      onStartEdit={startEdit}
                      onCancel={onCancel}
                    />
                  ) : undefined
                }
              />
              {activeSection === "identity" ? (
                <OrgIdentityDocuments
                  endpoint="/api/org/me/profile/identity-documents"
                  canEdit={canEditIdentity}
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
                  approvedDocumentIds={approvedDocumentIds}
                />
              ) : null}
              {activeSection === "bank" ? (
                <div className="employee-profile-documents employee-profile-subcard">
                  <OrgNamedDocuments
                    ref={namedDocsRef}
                    endpoint="/api/org/me/profile/documents"
                    canEdit={canEditBank || canEditStatutory}
                    editing={editing}
                    documentType="bank_statutory"
                    includeTypes={["bank_statutory", "tax_form"]}
                    initialDocuments={profileDocuments}
                    onLoaded={setProfileDocuments}
                    onChanged={() => void refreshDocumentsAndStatuses()}
                    onPendingChange={setHasPendingUploadFiles}
                    title="Related Documents"
                    statusBadges={relatedDocumentBadges}
                    showRejectedHighlight={false}
                    approvedDocumentIds={approvedDocumentIds}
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
        </section>

        {isEmployed ? (
          activeSection === "job" ? (
            <>
              {activeExitCase ? (
                <div className="profile-exit-card">
                  <div className="profile-exit-card-header">
                    <h3 className="profile-exit-title">Employee Exit Status</h3>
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
                        <h4 className="profile-exit-request-title">
                          {EXIT_TYPE_LABELS[activeExitCase.exitType]}
                        </h4>
                        <p className="profile-exit-request-desc">
                          {activeExitCase.status === "draft" &&
                          activeExitCase.exitType === "voluntary"
                            ? "Your voluntary exit request is awaiting acknowledgment."
                            : "This exit case is in progress."}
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
                    <h3 className="profile-exit-title">{REQUEST_VOLUNTARY_EXIT_LABEL}</h3>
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
                    {REQUEST_VOLUNTARY_EXIT_LABEL}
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
                    className="profile-exit-modal-card offboarding-flow"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="profile-exit-modal-title"
                  >
                    <div className="profile-exit-modal-head">
                      <div className="profile-exit-modal-title-row">
                        <h2 id="profile-exit-modal-title" className="profile-exit-modal-title">
                          {REQUEST_VOLUNTARY_EXIT_LABEL}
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
                        <FilePicker
                          id="exit-resignation-letter"
                          accept=".pdf,.docx,.jpg,.jpeg,.png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,image/jpeg,image/png"
                          file={resignationFile}
                          onChange={(file) => {
                            if (file && file.size > 10 * 1024 * 1024) {
                              showError("File must be 10 MB or smaller.");
                              return;
                            }
                            setResignationFile(file);
                          }}
                          label="Choose file"
                          hint="Optional · PDF, DOCX, JPG, PNG · Max 10 MB"
                        />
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
                          {exitSubmitting ? "Submitting..." : REQUEST_VOLUNTARY_EXIT_LABEL}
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

      <ProfileSaveConfirmModal
        open={showSaveConfirmModal}
        saving={saving}
        onClose={() => setShowSaveConfirmModal(false)}
        onConfirm={() => void executeSave()}
      />
    </div>
  );
}
