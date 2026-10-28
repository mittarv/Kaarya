import { Link } from "react-router-dom";
import { formatDmy } from "../lib/dates";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  CircleAlert,
  Eye,
  FileText,
  Info,
  Landmark,
  Mail,
  MapPin,
  Paperclip,
  PencilLine,
  RotateCcw,
  Send,
  ShieldCheck,
  UserPlus,
  Trash2,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { readUser, saveSession, getToken, orgSlugFromUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import { findCountryOption } from "../lib/country-options";
import { personDisplayName } from "../lib/display-name";
import { orgPath } from "../lib/paths";
import { validateMobileNumber, validatePostalCode } from "../lib/profile-contact";
import {
  BANK_ACCOUNT_TYPE_OPTIONS,
  displayDate,
  displayLabel,
  displayValue,
  EMPTY_VALUE,
  EMPLOYMENT_STATUS_LABELS,
  fullName,
  GENDER_LABELS,
  IDENTITY_DOCUMENT_OPTIONS,
  identityExpiryRule,
  VERIFICATION_STATUS_OPTIONS,
} from "../lib/profile-display";
import { removeProfilePhoto, uploadProfilePhoto } from "../lib/upload-logo";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import type { EmployeeDocument, EmployeeDocumentType, ExitCase, PersonRecord } from "../lib/types";
import Button from "../ui/Button";
import Callout from "../ui/Callout";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import LogoControl from "../ui/LogoControl";
import OrgEmployeeDocuments from "../ui/OrgEmployeeDocuments";
import { PersonAvatar } from "../ui/PersonAvatar";
import Select, { GENDER_OPTIONS } from "../ui/Select";
import CountrySelect from "../ui/CountrySelect";
import SensitiveField, { fieldIsMasked } from "../ui/SensitiveField";
import SettingsFold from "../ui/SettingsFold";
import PhoneInput from "../ui/PhoneInput";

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

const MARITAL_OPTIONS = [
  { value: "", label: "Select" },
  { value: "single", label: "Single" },
  { value: "married", label: "Married" },
  { value: "divorced", label: "Divorced" },
  { value: "widowed", label: "Widowed" },
  { value: "other", label: "Other" },
];

const optionLabel = (
  value: string | null | undefined,
  options: Array<{ value: string; label: string }>,
) => {
  if (!value?.trim()) {
    return EMPTY_VALUE;
  }
  const match = options.find((row) => row.value === value);
  return match?.label || displayValue(value);
};

function VerificationHint({ status }: { status: string | null | undefined }) {
  const detail = status?.trim() ? optionLabel(status, VERIFICATION_STATUS_OPTIONS) : "Not provided";
  const text = `Verification status, ${detail === EMPTY_VALUE ? "Not provided" : detail}`;
  return (
    <span className="profile-verify-hint" tabIndex={0} data-tip={text} aria-label={text}>
      <CircleAlert size={15} strokeWidth={2.2} aria-hidden />
    </span>
  );
}

function ReadField({
  label,
  value,
  wide,
  alert,
  badge,
  badgeTone = "neutral",
  className,
  children,
}: {
  label: string;
  value?: string;
  wide?: boolean;
  alert?: boolean;
  badge?: string;
  badgeTone?: "neutral" | "blue" | "amber";
  className?: string;
  children?: ReactNode;
}) {
  const empty = alert ?? (!children && (!value || value === EMPTY_VALUE));
  return (
    <div
      className={`profile-read-field${empty ? " is-empty" : ""}${wide ? " is-wide" : ""}${className ? ` ${className}` : ""}`}
    >
      <div className="profile-read-label-row">
        <span className="profile-read-label">
          {label}
          {empty ? (
            <CircleAlert
              className="profile-field-alert"
              size={14}
              strokeWidth={2.2}
              aria-label="Not provided"
            />
          ) : null}
        </span>
        {badge ? <span className={`profile-read-label-badge is-${badgeTone}`}>{badge}</span> : null}
      </div>
      <div className="profile-read-value">{children || value || EMPTY_VALUE}</div>
    </div>
  );
}

const missing = (value: string | null | undefined) => !value?.trim();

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
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState<SelfProfile | null>(null);
  const [editingSection, setEditingSection] = useState<
    "personal" | "identity" | "bank" | "statutory" | null
  >(null);
  const [viewingSection, setViewingSection] = useState<
    "personal" | "identity" | "bank" | "statutory" | "documents" | null
  >(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoRemoved, setPhotoRemoved] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [revealedFields, setRevealedFields] = useState<Set<string>>(new Set());
  const onDocumentsChange = useCallback((docs: EmployeeDocument[]) => {
    setMeta((current) => (current ? { ...current, documents: docs } : current));
  }, []);
  const user = readUser();
  const slug = orgSlugFromUser(user);
  const orgName = user?.memberships?.[0]?.organization.name;
  const countries = useCountryCatalog();
  const selectedCountry = findCountryOption(countries, form.country);
  const postalLabel = selectedCountry?.postalLabel || "Postal code";
  const revealPath = "/api/org/me/profile/reveal-field";

  const onCountryChange = (next: string) => {
    setForm((current) => ({ ...current, country: next }));
  };

  // Exit Case & Handover States
  const [activeExitCase, setActiveExitCase] = useState<ExitCase | null>(null);
  const [showExitModal, setShowExitModal] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [submittedExitCase, setSubmittedExitCase] = useState<ExitCase | null>(null);
  const [exitSubmitting, setExitSubmitting] = useState(false);

  // Voluntary Exit Form State
  const [proposedLwd, setProposedLwd] = useState("");
  const [exitReason, setExitReason] = useState("");
  const [personalEmail, setPersonalEmail] = useState("");
  const [contactNumber, setContactNumber] = useState("");
  const [resignationFile, setResignationFile] = useState<File | null>(null);

  useEffect(() => {
    if (!isEmployed) {
      setActiveExitCase(null);
      return;
    }
    void api<{ success: true; data: ExitCase[] }>("/api/org/exit/cases?mine=true")
      .then((res) => {
        const cases = res.data || [];
        const current = cases.find((c) => c.status !== "closed") || null;
        setActiveExitCase(current);
      })
      .catch(() => {
        // Silently ignore if not authorized or not available
      });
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
      if (previewRes.data?.earliestRelievingDate) {
        setProposedLwd(previewRes.data.earliestRelievingDate);
      }
    } catch {
      if (!proposedLwd) {
        const d = new Date();
        d.setDate(d.getDate() + 30);
        setProposedLwd(d.toISOString().slice(0, 10));
      }
    }
    setShowExitModal(true);
  };

  const handleExitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proposedLwd) {
      showError("Please specify your proposed last working day.");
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
            lastWorkingDay: proposedLwd,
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
          const form = new FormData();
          form.append("document", resignationFile);
          form.append("title", resignationFile.name);
          form.append("fieldKey", "resignation_letter");
          await api(`/api/org/exit/cases/${created.id}/documents`, {
            method: "POST",
            body: form,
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
      setSubmittedExitCase(created);
      setShowExitModal(false);
      setShowSuccessModal(true);
      if (documentError) {
        showError(documentError);
      } else {
        showSuccess("Your voluntary exit request has been submitted.");
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to submit resignation request.");
    } finally {
      setExitSubmitting(false);
    }
  };

  useEffect(() => {
    if (!photoFile) {
      setPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(photoFile);
    setPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photoFile]);

  const applyProfile = (data: SelfProfile) => {
    const next = {
      firstName: data.firstName || "",
      lastName: data.lastName || "",
      phone: data.phone || data.profile.phone || "",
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
      governmentId: data.profile.governmentId || "",
      bankAccountHolderName: data.profile.bankAccountHolderName || "",
      bankName: data.profile.bankName || "",
      bankCode: data.profile.bankCode || "",
      bankBranch: data.profile.bankBranch || "",
      bankAccountType: data.profile.bankAccountType || "",
      bankAccountNumber: data.profile.bankAccountNumber || "",
      taxIdentifier: data.profile.taxIdentifier || "",
      uan: data.profile.uan || "",
      pfNumber: data.profile.pfNumber || "",
      esicNumber: data.profile.esicNumber || "",
    };
    setMeta(data);
    setForm(next);
    setSnapshot(next);
    setEditingSection(null);
    setViewingSection(null);
    setPhotoFile(null);
    setPhotoRemoved(false);
    setPhotoError("");
    setRevealedFields(new Set());
  };

  useEffect(() => {
    void api<{ success: true; data: SelfProfile }>("/api/org/me/profile")
      .then((body) => applyProfile(body.data))
      .catch((err) => showError(err instanceof Error ? err.message : "Could not load profile."))
      .finally(() => setLoading(false));
  }, [showError]);

  const set = (key: string, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const masked = meta?.maskedFields;
  const canReveal = meta?.permissions?.canRevealSensitive ?? true;
  const markRevealed = (key: string) =>
    setRevealedFields((current) => {
      const next = new Set(current);
      next.add(key);
      return next;
    });

  const onSave = submitHandler(async () => {
    if (!editingSection) return;
    if (editingSection === "personal") {
      const phoneError = validateMobileNumber(form.phone, countries, form.country);
      if (phoneError) {
        showError(phoneError);
        return;
      }
      if (form.alternatePhone) {
        const alternateError = validateMobileNumber(form.alternatePhone, countries, form.country);
        if (alternateError) {
          showError(`Alternate phone: ${alternateError}`);
          return;
        }
      }
      const emergencyPhoneError = validateMobileNumber(
        form.emergencyContactPhone,
        countries,
        form.country,
      );
      if (emergencyPhoneError) {
        showError(`Emergency contact mobile: ${emergencyPhoneError}`);
        return;
      }
      const postalError = validatePostalCode(form.postalCode, countries, form.country);
      if (postalError) {
        showError(postalError);
        return;
      }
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
            }
          : editingSection === "statutory"
            ? {
                section: "statutory" as const,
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
                gender: form.gender,
                nationality: form.nationality || null,
                maritalStatus: form.maritalStatus || null,
                personalEmail: form.personalEmail || null,
                bloodGroup: form.bloodGroup || null,
                emergencyContactName: form.emergencyContactName,
                emergencyContactPhone: form.emergencyContactPhone,
                emergencyContactRelation: form.emergencyContactRelation || null,
                addressLine1: form.addressLine1,
                permanentAddressLine1: form.permanentAddressLine1 || null,
                permanentAddressLine2: form.permanentAddressLine2 || null,
                permanentCity: form.permanentCity || null,
                permanentState: form.permanentState || null,
                permanentPostalCode: form.permanentPostalCode || null,
                permanentCountry: form.permanentCountry || null,
                addressLine2: form.addressLine2 || null,
                city: form.city,
                state: form.state || null,
                postalCode: form.postalCode || null,
                country: form.country,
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

      let avatarUrl = photoRemoved ? null : (meta?.avatarUrl ?? null);
      if (editingSection === "personal") {
        if (photoFile) {
          avatarUrl = await uploadProfilePhoto(photoFile);
        } else if (photoRemoved && meta?.avatarUrl) {
          await removeProfilePhoto();
          avatarUrl = null;
        }
      }

      const token = getToken();
      const sessionUser = readUser();
      if (token && sessionUser) {
        const next = {
          ...sessionUser,
          firstName: body.data.firstName || form.firstName,
          lastName: body.data.lastName || form.lastName,
          phone: body.data.phone ?? form.phone,
          avatarUrl,
        };
        saveSession(token, next);
        onUserNameChange?.(personDisplayName(next.firstName, next.lastName, orgName, next.email));
      }
      const refreshed = await api<{ success: true; data: SelfProfile }>("/api/org/me/profile");
      applyProfile({ ...refreshed.data, avatarUrl });
      showSuccess(body.message || "Profile saved.");
    } finally {
      setSaving(false);
    }
  }, showError);

  const dirty =
    Boolean(editingSection) &&
    (JSON.stringify(form) !== JSON.stringify(snapshot) || Boolean(photoFile) || photoRemoved);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const discardEdits = () => {
    setForm({ ...snapshot });
    setPhotoFile(null);
    setPhotoRemoved(false);
    setPhotoError("");
    setEditingSection(null);
    setViewingSection(null);
  };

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

  const shownPhoto = photoRemoved ? null : photoPreview || meta.avatarUrl || null;
  const name = fullName(meta.firstName, meta.lastName) || meta.email;
  const preferred = meta.profile.preferredName?.trim();
  const status = displayLabel(meta.employmentStatus, EMPLOYMENT_STATUS_LABELS);
  const role = meta.designation?.name || meta.roleName || roleName || EMPTY_VALUE;
  const department = meta.department?.name || EMPTY_VALUE;
  const manager = meta.reportsTo?.name || EMPTY_VALUE;
  const rawEmploymentType = displayValue(meta.employmentType);
  const employmentType =
    !rawEmploymentType || ["user", "employee"].includes(rawEmploymentType.toLowerCase())
      ? EMPTY_VALUE
      : rawEmploymentType;
  const workLocation = meta.workLocation?.trim();
  const address = [
    meta.profile.addressLine1,
    meta.profile.addressLine2,
    meta.profile.city,
    meta.profile.state,
    meta.profile.postalCode,
  ]
    .filter(Boolean)
    .join(", ");
  const identityType = optionLabel(meta.profile.identityDocumentType, IDENTITY_DOCUMENT_OPTIONS);
  const countryName =
    findCountryOption(countries, meta.profile.country)?.name ||
    displayValue(meta.profile.country === "IN" ? "India" : meta.profile.country);
  const canEditPersonal = Boolean(meta.permissions?.canEditPersonal);
  const canEditIdentity = Boolean(meta.permissions?.canEditIdentity);
  const canEditBank = Boolean(meta.permissions?.canEditBank);
  const canEditStatutory = Boolean(meta.permissions?.canEditStatutory);
  const canEditJob = Boolean(meta.permissions?.canEditJob);
  const canManageDocuments = meta?.permissions?.canManageDocuments ?? true;
  const canEditSection = (
    section: "personal" | "identity" | "bank" | "statutory" | "documents",
  ) => {
    if (section === "personal") return canEditPersonal;
    if (section === "identity") return canEditIdentity;
    if (section === "bank") return canEditBank;
    if (section === "statutory") return canEditStatutory;
    if (section === "documents") return canManageDocuments;
    return false;
  };
  const clearSectionFields = (section: "personal" | "identity" | "bank" | "statutory") => {
    if (section === "personal") {
      setForm((current) => ({
        ...current,
        firstName: "",
        lastName: "",
        preferredName: "",
        gender: "",
        dateOfBirth: "",
        personalEmail: "",
        phone: "",
        alternatePhone: "",
        addressLine1: "",
        addressLine2: "",
        city: "",
        state: "",
        postalCode: "",
        emergencyContactName: "",
        emergencyContactRelation: "",
        emergencyContactPhone: "",
      }));
    } else if (section === "identity") {
      setForm((current) => ({
        ...current,
        identityDocumentType: "",
        governmentId: "",
        identityIssuingCountry: "",
        identityExpiresOn: "",
      }));
    } else if (section === "bank") {
      setForm((current) => ({
        ...current,
        bankAccountNumber: "",
        bankCode: "",
        bankName: "",
        bankAccountType: "",
      }));
    } else if (section === "statutory") {
      setForm((current) => ({
        ...current,
        taxIdentifier: "",
        uan: "",
        pfNumber: "",
        esicNumber: "",
      }));
    }
  };

  const sectionFooterActions = (
    section: "personal" | "identity" | "bank" | "statutory",
    canEdit: boolean,
  ) => {
    if (!canEdit || editingSection !== section) return null;
    return (
      <div className="profile-form-footer-actions">
        <button
          type="button"
          className="profile-fold-action profile-clear-button"
          onClick={() => clearSectionFields(section)}
          disabled={saving}
          title="Clear all fields in this section"
        >
          <RotateCcw size={14} strokeWidth={2.1} aria-hidden="true" />
          <span>Clear all</span>
        </button>
        <div className="profile-form-footer-end">
          <Button
            type="button"
            variant="ghost"
            className="profile-fold-action profile-cancel-button"
            onClick={discardEdits}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            className="profile-fold-action profile-save-button"
            disabled={saving}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    );
  };

  const sensitive = (fieldKey: string, label: string, value: string | null | undefined) => (
    <SensitiveField
      fieldKey={fieldKey}
      label={label}
      value={value || ""}
      masked={fieldIsMasked(masked, fieldKey) && !revealedFields.has(fieldKey)}
      userId={meta.id}
      canReveal={canReveal}
      disabled
      revealPath={revealPath}
      emptyLabel={EMPTY_VALUE}
      compact
      onRevealed={() => markRevealed(fieldKey)}
      onHidden={() =>
        setRevealedFields((current) => {
          const next = new Set(current);
          next.delete(fieldKey);
          return next;
        })
      }
    />
  );

  const profileSections = [
    {
      key: "personal",
      title: "Personal Details",
      description: "Add your personal information, contact details and emergency contact.",
      isComplete: [
        form.firstName,
        form.lastName,
        form.phone,
        form.dateOfBirth,
        form.gender,
        form.addressLine1,
        form.city,
        form.country,
        form.emergencyContactName,
        form.emergencyContactPhone,
      ].every(Boolean),
    },
    {
      key: "identity",
      title: "Identity Details",
      description: "Provide your identity documents details and other KYC information.",
      isComplete: Boolean(form.identityDocumentType && form.governmentId),
    },
    {
      key: "bank",
      title: "Bank Details",
      description: "Add your bank account information for salary processing.",
      isComplete: Boolean(
        form.bankAccountHolderName && form.bankName && form.bankCode && form.bankAccountNumber,
      ),
    },
    {
      key: "statutory",
      title: "Statutory Details",
      description: "Provide your tax and statutory information.",
      isComplete: Boolean(form.taxIdentifier || form.uan || form.pfNumber || form.esicNumber),
    },
    {
      key: "documents",
      title: "Documents",
      description: "Upload your required documents.",
      isComplete: Boolean(meta.documents?.length),
    },
  ] as const;

  const completedSections = profileSections.filter((section) => section.isComplete).length;
  const remainingSections = Math.max(profileSections.length - completedSections, 0);
  const profileCompletionPercent = Math.round((completedSections / profileSections.length) * 100);
  const identityExpiry = identityExpiryRule(form.identityDocumentType);
  const identityExpiryDisabled = identityExpiry === "none";

  return (
    <div className="org-stack profile-page">
      {!editingSection && !viewingSection ? (
        <div className="profile-selection-shell">
          <header className="profile-selection-header">
            <div>
              <h1>My Profile</h1>
              <p>Complete your profile to help us keep your information up to date.</p>
            </div>
            {remainingSections > 0 ? (
              <button
                type="button"
                className="profile-fold-action profile-view-edit"
                onClick={() => {
                  const firstIncomplete = profileSections.find((s) => !s.isComplete);
                  if (firstIncomplete) {
                    setViewingSection(firstIncomplete.key);
                    if (
                      firstIncomplete.key !== "documents" &&
                      canEditSection(firstIncomplete.key)
                    ) {
                      setEditingSection(firstIncomplete.key);
                    }
                  }
                }}
              >
                <PencilLine size={14} strokeWidth={2.1} aria-hidden="true" />
                <span>Complete Profile</span>
              </button>
            ) : null}
          </header>

          {meta.pendingProfileChange ? (
            <p className="hint">
              Your {meta.pendingProfileChange.section} update is pending approval. The current
              profile stays unchanged until an administrator approves it.
            </p>
          ) : null}

          {meta.profileComplete === false && meta.missingFields?.length ? (
            <Callout className="profile-dashboard-alert" tone="info" title="Complete your profile">
              A few required details are still empty. Click any incomplete section below to complete
              them.
            </Callout>
          ) : null}

          <div className="profile-selection-summary">
            <div className="profile-selection-person">
              <div className="profile-selection-head-row">
                <div
                  className={`profile-selection-avatar-wrapper${
                    meta.employmentStatus?.toLowerCase() === "active" ? " is-active" : ""
                  }`}
                >
                  <PersonAvatar
                    firstName={meta.firstName}
                    lastName={meta.lastName}
                    email={meta.email}
                    avatarUrl={shownPhoto}
                    className="profile-selection-avatar"
                  />
                </div>
                <div className="profile-selection-name-col">
                  <div className="profile-selection-title">
                    <h2 title={name}>{name}</h2>
                    <span
                      className={`profile-selection-status${
                        meta.employmentStatus?.toLowerCase() === "active"
                          ? " is-active"
                          : " is-attention"
                      }`}
                    >
                      {status}
                    </span>
                  </div>
                  <p className="profile-selection-role" title={role}>
                    {role}
                  </p>
                </div>
              </div>

              <div className="profile-selection-meta">
                <span>
                  <small>Employee ID</small>
                  <strong>{displayValue(meta.employeeNumber)}</strong>
                </span>
                <span>
                  <small>Department</small>
                  <strong>{department}</strong>
                </span>
                <span>
                  <small>Work Location</small>
                  <strong>{workLocation || EMPTY_VALUE}</strong>
                </span>
                <span>
                  <small>Type</small>
                  <strong>{employmentType}</strong>
                </span>
                <span>
                  <small>Reports to</small>
                  <strong>{manager}</strong>
                </span>
              </div>
            </div>

            <div className="profile-selection-completion">
              <div
                className="profile-completion-ring"
                style={{
                  background: `conic-gradient(var(--color-primary, #0d5872) 0 ${profileCompletionPercent}%, var(--line-muted, #dfe6ec) ${profileCompletionPercent}% 100%)`,
                }}
              >
                <div className="profile-completion-ring-inner">
                  <div>
                    <strong>{profileCompletionPercent}%</strong>
                  </div>
                </div>
              </div>
              <div className="profile-completion-copy">
                <div className="profile-completion-header">
                  <span className="profile-completion-label">Profile completion</span>
                  {remainingSections > 0 ? (
                    <span className="profile-completion-pill">
                      <span aria-hidden="true">●</span>
                      {remainingSections} left
                    </span>
                  ) : null}
                </div>
                <div className="profile-completion-status">
                  <strong>{completedSections}</strong>
                  <span> of {profileSections.length} required completed</span>
                </div>
                <div className="profile-completion-track" aria-hidden="true">
                  {Array.from({ length: profileSections.length }).map((_, index) => (
                    <span key={index} className={index < completedSections ? "is-filled" : ""} />
                  ))}
                </div>
                <small>Complete your profile to finish onboarding.</small>
              </div>
            </div>
          </div>

          <SettingsFold
            title="Job details"
            hint="View your organization, department and reporting role"
            defaultOpen
            actions={
              canEditJob ? (
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => window.location.assign(orgPath(slug, `people/${meta.id}`))}
                >
                  Edit
                </Button>
              ) : null
            }
          >
            <div className="profile-read-grid">
              <div className="profile-read-section">
                <h3>
                  <span className="profile-section-icon" aria-hidden="true">
                    <UserRound size={13} strokeWidth={2.2} />
                  </span>
                  Job & organizational details
                </h3>
                <div className="profile-read-grid-inner">
                  <ReadField label="Employee ID" value={displayValue(meta.employeeNumber)} />
                  <ReadField label="Employee status" value={status} />
                  <ReadField label="Date of joining" value={displayDate(meta.joinedOn)} />
                  <ReadField label="Date of confirmation" value={displayDate(meta.confirmedOn)} />
                  <ReadField label="Department" value={department} />
                  <ReadField label="Job role" value={role} />
                  <ReadField label="Job level" value={displayValue(meta.salaryGrade?.name)} />
                  <ReadField label="Employment type" value={employmentType} />
                  <ReadField label="Reporting manager" value={manager} />
                  <ReadField label="Entity / company" value={displayValue(meta.company?.name)} />
                  <ReadField label="Work location" value={displayValue(meta.workLocation)} />
                </div>
              </div>
            </div>
          </SettingsFold>

          <div className="profile-selection-block">
            <h3>Profile Selection</h3>
            <p>
              Keep your information up to date. Click on each section to view or complete the
              details.
            </p>

            <div className="profile-selection-list">
              {profileSections.map((section) => {
                const canEditCurrentSection =
                  section.key === "documents" ? canManageDocuments : canEditSection(section.key);
                const openSection = () => {
                  setViewingSection(section.key);
                  if (section.key === "documents") {
                    setEditingSection(null);
                    return;
                  }

                  if (section.isComplete) {
                    setEditingSection(null);
                    return;
                  }

                  if (canEditCurrentSection) {
                    setEditingSection(section.key);
                  }
                };
                const rowActionLabel = section.isComplete
                  ? "View"
                  : canEditCurrentSection
                    ? "Complete"
                    : "View";

                return (
                  <div
                    key={section.key}
                    className="profile-selection-row"
                    onClick={openSection}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openSection();
                      }
                    }}
                    style={{ cursor: "pointer" }}
                  >
                    <div className="profile-selection-row-copy">
                      <strong>{section.title}</strong>
                      <span>{section.description}</span>
                    </div>

                    <div
                      className={`profile-selection-row-actions${section.isComplete ? " is-view-only" : ""}`}
                    >
                      {section.isComplete ? null : (
                        <span className="profile-selection-badge is-progress">In progress</span>
                      )}
                      <button
                        type="button"
                        className={`profile-selection-button ${
                          section.isComplete ? "is-complete" : "is-progress"
                        }`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openSection();
                        }}
                      >
                        <span>{rowActionLabel}</span>
                        <ChevronRight size={15} strokeWidth={2.4} aria-hidden />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {isEmployed ? (
            <>
              {activeExitCase ? (
                <div className="profile-exit-card">
                  <div className="profile-exit-card-header">
                    <h3 className="profile-exit-title">Exit Request &amp; Handover</h3>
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
                        <h4 className="profile-exit-request-title">Voluntary Exit Request</h4>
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
                    <h3 className="profile-exit-title">Resignation &amp; Exit</h3>
                    <p className="profile-exit-subtitle">
                      Submit a voluntary resignation request, view your notice period policy, or
                      track your exit handover status.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void openExitModal()}
                    className="profile-exit-action-btn is-danger"
                  >
                    <Send size={15} />
                    Resignation &amp; Exit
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
                          Voluntary Exit Details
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
                          Proposed Last Working Day <span className="profile-exit-req">*</span>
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
                          Select your expected last working day.
                        </span>
                      </div>

                      <div className="profile-exit-form-group">
                        <label htmlFor="exit-reason" className="profile-exit-label">
                          Reason for Leaving <span className="profile-exit-req">*</span>
                        </label>
                        <select
                          id="exit-reason"
                          required
                          value={exitReason}
                          onChange={(e) => setExitReason(e.target.value)}
                          className="profile-exit-select"
                        >
                          <option value="">Select option...</option>
                          <option value="Better Opportunity">Better Opportunity</option>
                          <option value="Career Change">Career Change</option>
                          <option value="Relocation">Relocation</option>
                          <option value="Personal / Family Reasons">
                            Personal / Family Reasons
                          </option>
                          <option value="Higher Education">Higher Education</option>
                          <option value="Health Reasons">Health Reasons</option>
                          <option value="Other">Other</option>
                        </select>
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
                          Cancel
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

              {showSuccessModal && (
                <div
                  className="profile-exit-modal-overlay"
                  role="presentation"
                  onClick={(e) => {
                    if (e.target === e.currentTarget) setShowSuccessModal(false);
                  }}
                >
                  <div
                    className="profile-exit-modal-card profile-exit-success-modal-card"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="profile-exit-success-title"
                  >
                    <button
                      type="button"
                      className="profile-exit-modal-close profile-exit-success-close"
                      aria-label="Close"
                      onClick={() => setShowSuccessModal(false)}
                    >
                      <X size={20} />
                    </button>

                    <div className="profile-exit-success-badge" aria-hidden>
                      <Check size={32} strokeWidth={2.8} />
                    </div>

                    <h2 id="profile-exit-success-title" className="profile-exit-success-title">
                      Exit Request Submitted
                    </h2>
                    <p className="profile-exit-success-desc">
                      Your voluntary exit request has been submitted successfully. Your request will
                      be reviewed by your manager/HR. You can track the status from Exit Request
                      &amp; Handover.
                    </p>

                    <div className="profile-exit-success-box">
                      <div className="profile-exit-success-row">
                        <span className="profile-exit-success-label">Request ID</span>
                        <span className="profile-exit-success-val">
                          {formatRequestId(submittedExitCase?.id)}
                        </span>
                      </div>
                      <div className="profile-exit-success-row">
                        <span className="profile-exit-success-label">Exit Type</span>
                        <span className="profile-exit-success-val">Voluntary Exit</span>
                      </div>
                      <div className="profile-exit-success-row">
                        <span className="profile-exit-success-label">
                          Requested Last Working Date
                        </span>
                        <span className="profile-exit-success-val">
                          {formatExitDate(submittedExitCase?.lastWorkingDay)}
                        </span>
                      </div>
                      <div className="profile-exit-success-row">
                        <span className="profile-exit-success-label">Submitted on</span>
                        <span className="profile-exit-success-val">
                          {formatExitDate(submittedExitCase?.createdAt)}
                        </span>
                      </div>
                      <div className="profile-exit-success-row">
                        <span className="profile-exit-success-label">Status</span>
                        <span className="profile-exit-badge-pending">
                          {formatExitStatusLabel(submittedExitCase?.status)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : canManageOnboarding ? (
            <div className="profile-exit-card profile-exit-initial-card">
              <div>
                <h3 className="profile-exit-title">Onboarding</h3>
                <p className="profile-exit-subtitle">
                  Invite people into the entity and track onboarding that is still in progress.
                </p>
              </div>
              <Link
                to={`${orgPath(slug, "people")}?roster=onboarding`}
                className="profile-exit-action-btn"
                style={{ textDecoration: "none" }}
              >
                <UserPlus size={15} />
                Onboarding
              </Link>
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <div className={viewingSection ? "profile-view-shell" : "profile-edit-shell"}>
            {(viewingSection || editingSection) && (
              <header className="app-hero profile-page-head profile-view-header">
                <div className="profile-view-hero">
                  <div className="profile-view-heading-copy">
                    {viewingSection || editingSection ? (
                      <>
                        <div className="profile-view-title-row">
                          <button
                            type="button"
                            className="profile-view-back"
                            aria-label="Back"
                            onClick={() => {
                              setViewingSection(null);
                              setEditingSection(null);
                            }}
                          >
                            <ArrowLeft size={16} strokeWidth={2.2} aria-hidden="true" />
                          </button>
                          <h1>
                            {
                              profileSections.find(
                                (section) => section.key === (viewingSection || editingSection),
                              )?.title
                            }
                          </h1>
                        </div>
                        <p className="profile-view-description">
                          {
                            profileSections.find(
                              (section) => section.key === (viewingSection || editingSection),
                            )?.description
                          }
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="eyebrow" style={{ margin: 0 }}>
                          <Link to={orgPath(slug, "")}>Dashboard</Link>
                          <span aria-hidden> / </span>
                          Profile
                        </p>
                        <h1>Profile</h1>
                      </>
                    )}
                  </div>

                  <div className="profile-view-hero-actions">
                    {viewingSection &&
                    !editingSection &&
                    viewingSection !== "documents" &&
                    canEditSection(viewingSection) ? (
                      <button
                        type="button"
                        className="profile-fold-action profile-view-edit"
                        onClick={() => setEditingSection(viewingSection)}
                      >
                        <PencilLine size={14} strokeWidth={2.1} aria-hidden="true" />
                        <span>Edit Details</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              </header>
            )}

            {!viewingSection && meta.profileComplete === false && meta.missingFields?.length ? (
              <Callout
                className="profile-dashboard-alert"
                tone="info"
                title="Complete your profile"
              >
                {editingSection
                  ? "Fill these required fields, then save."
                  : "A few required details are still empty. Open the section to continue and complete them."}
              </Callout>
            ) : null}

            {!viewingSection ? (
              <section className="card profile-summary-card" aria-label="Employee summary">
                <div className="profile-summary-identity">
                  <div
                    className={`profile-summary-avatar${meta.employmentStatus === "active" ? " is-active" : ""}`}
                  >
                    <PersonAvatar
                      firstName={meta.firstName}
                      lastName={meta.lastName}
                      email={meta.email}
                      avatarUrl={shownPhoto}
                      size="lg"
                    />
                  </div>
                  <div className="profile-summary-copy">
                    <div className="profile-summary-title">
                      <h2 title={name}>{name}</h2>
                      <span
                        className={`status-pill${meta.employmentStatus === "active" ? " is-active" : " is-attention"}`}
                      >
                        {status}
                      </span>
                      {employmentType !== EMPTY_VALUE ? (
                        <span className="profile-chip">{employmentType}</span>
                      ) : null}
                    </div>
                    {preferred ? (
                      <p className="profile-preferred">Preferred name · {preferred}</p>
                    ) : null}
                    <p className="profile-summary-contact">
                      {workLocation ? (
                        <span>
                          <MapPin size={14} strokeWidth={2.2} aria-hidden />
                          {workLocation}
                        </span>
                      ) : null}
                      <span>{meta.email}</span>
                    </p>
                  </div>
                </div>
                <dl className="profile-summary-meta">
                  <div>
                    <dt>Employee ID</dt>
                    <dd className={meta.employeeNumber ? undefined : "is-empty"}>
                      {displayValue(meta.employeeNumber)}
                    </dd>
                  </div>
                  <div>
                    <dt>Job role</dt>
                    <dd className={role === EMPTY_VALUE ? "is-empty" : undefined}>{role}</dd>
                  </div>
                  <div>
                    <dt>Department</dt>
                    <dd className={department === EMPTY_VALUE ? "is-empty" : undefined}>
                      {department}
                    </dd>
                  </div>
                  <div>
                    <dt>Reporting manager</dt>
                    <dd className={manager === EMPTY_VALUE ? "is-empty" : undefined}>{manager}</dd>
                  </div>
                </dl>
              </section>
            ) : null}

            {!viewingSection ? (
              <SettingsFold
                title="Job details"
                defaultOpen
                actions={
                  canEditJob ? (
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => window.location.assign(orgPath(slug, `people/${meta.id}`))}
                    >
                      Edit
                    </Button>
                  ) : null
                }
              >
                <div className="profile-read-grid">
                  <ReadField label="Employee ID" value={displayValue(meta.employeeNumber)} />
                  <ReadField label="Employee status" value={status} />
                  <ReadField label="Date of joining" value={displayDate(meta.joinedOn)} />
                  <ReadField label="Date of confirmation" value={displayDate(meta.confirmedOn)} />
                  <ReadField label="Department" value={department} />
                  <ReadField label="Job role" value={role} />
                  <ReadField label="Job level" value={displayValue(meta.salaryGrade?.name)} />
                  <ReadField label="Employment type" value={employmentType} />
                  <ReadField label="Reporting manager" value={manager} />
                  <ReadField label="Entity / company" value={displayValue(meta.company?.name)} />
                  <ReadField label="Work location" value={displayValue(meta.workLocation)} />
                </div>
              </SettingsFold>
            ) : null}

            {!viewingSection || viewingSection === "personal" ? (
              <form
                className={`profile-personal-form${editingSection === "personal" ? " is-editing" : " is-readonly"}`}
                onSubmit={(event) => {
                  if (editingSection !== "personal") {
                    event.preventDefault();
                    return;
                  }
                  void onSave(event);
                }}
              >
                <SettingsFold
                  title={viewingSection ? "" : "Personal details"}
                  openWhen={
                    editingSection === "personal" ||
                    viewingSection === "personal" ||
                    meta.profileComplete === false
                  }
                >
                  {editingSection === "personal" ? (
                    <div className="profile-details-fields">
                      <div className="profile-details-section">
                        <div className="profile-details-section-head">
                          <span className="profile-details-section-icon" aria-hidden>
                            <UserRound size={14} strokeWidth={2.2} />
                          </span>
                          <h3>Basic information</h3>
                        </div>
                        <div className="profile-identity">
                          <LogoControl
                            variant="photo"
                            previewUrl={shownPhoto}
                            error={photoError}
                            emptyLabel="Photo"
                            hint=""
                            onPicked={(file) => {
                              setPhotoFile(file);
                              setPhotoRemoved(false);
                              setPhotoError("");
                            }}
                            onRemove={() => {
                              setPhotoFile(null);
                              setPhotoRemoved(true);
                              setPhotoError("");
                            }}
                            onError={setPhotoError}
                          />
                          <div className="profile-identity-fields">
                            <div className="profile-basic-grid">
                              <label>
                                <FieldLabel required>First name</FieldLabel>
                                <input
                                  value={form.firstName || ""}
                                  onChange={(e) => set("firstName", e.target.value)}
                                  maxLength={100}
                                  required
                                />
                              </label>
                              <label>
                                <FieldLabel required>Last name</FieldLabel>
                                <input
                                  value={form.lastName || ""}
                                  onChange={(e) => set("lastName", e.target.value)}
                                  maxLength={100}
                                  required
                                />
                              </label>
                              <label>
                                Preferred name
                                <input
                                  value={form.preferredName || ""}
                                  onChange={(e) => set("preferredName", e.target.value)}
                                  maxLength={100}
                                />
                              </label>
                              <label>
                                <FieldLabel required>Gender</FieldLabel>
                                <Select
                                  value={form.gender || ""}
                                  onChange={(next) => set("gender", next)}
                                  required
                                  options={GENDER_OPTIONS}
                                />
                              </label>
                              <label>
                                <FieldLabel required>Date of birth</FieldLabel>
                                <input
                                  type="date"
                                  value={form.dateOfBirth || ""}
                                  onChange={(e) => set("dateOfBirth", e.target.value)}
                                  required
                                />
                              </label>
                              <label>
                                Nationality
                                <input
                                  value={form.nationality || ""}
                                  onChange={(e) => set("nationality", e.target.value)}
                                  maxLength={80}
                                />
                              </label>
                              <label>
                                Marital status
                                <Select
                                  value={form.maritalStatus || ""}
                                  onChange={(next) => set("maritalStatus", next)}
                                  options={MARITAL_OPTIONS}
                                />
                              </label>
                              <label>
                                Blood group
                                <input
                                  value={form.bloodGroup || ""}
                                  onChange={(e) => set("bloodGroup", e.target.value)}
                                  maxLength={10}
                                />
                              </label>
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="profile-details-section">
                        <div className="profile-details-section-head">
                          <span className="profile-details-section-icon" aria-hidden>
                            <Mail size={14} strokeWidth={2.2} />
                          </span>
                          <h3>Contact information</h3>
                        </div>
                        <div className="profile-contact-grid">
                          <label>
                            Work email
                            <input value={meta.email} disabled />
                          </label>
                          <label>
                            Personal email
                            <input
                              type="email"
                              value={form.personalEmail || ""}
                              onChange={(e) => set("personalEmail", e.target.value)}
                              maxLength={120}
                            />
                          </label>
                          <label>
                            <FieldLabel required>Contact number</FieldLabel>
                            <PhoneInput
                              value={form.phone || ""}
                              onChange={(val) => set("phone", val)}
                              countries={countries}
                              country={form.country}
                              required
                            />
                          </label>
                          <label>
                            Alternate phone
                            <PhoneInput
                              value={form.alternatePhone || ""}
                              onChange={(val) => set("alternatePhone", val)}
                              countries={countries}
                              country={form.country}
                            />
                          </label>
                        </div>
                      </div>

                      <div className="profile-details-section">
                        <div className="profile-details-section-head">
                          <span className="profile-details-section-icon" aria-hidden>
                            <MapPin size={14} strokeWidth={2.2} />
                          </span>
                          <h3>Address</h3>
                        </div>
                        <div className="profile-edit-grid">
                          <label>
                            <FieldLabel required>Country</FieldLabel>
                            <CountrySelect
                              value={form.country || ""}
                              onChange={onCountryChange}
                              required
                            />
                          </label>
                          <label>
                            {postalLabel}
                            <input
                              value={form.postalCode || ""}
                              onChange={(e) => set("postalCode", e.target.value)}
                              placeholder={selectedCountry?.postalHint || postalLabel}
                              maxLength={20}
                            />
                          </label>
                          <label>
                            <FieldLabel required>City</FieldLabel>
                            <input
                              value={form.city || ""}
                              onChange={(e) => set("city", e.target.value)}
                              maxLength={80}
                              required
                            />
                          </label>
                          <label>
                            State
                            <input
                              value={form.state || ""}
                              onChange={(e) => set("state", e.target.value)}
                              maxLength={80}
                            />
                          </label>
                          <label className="is-wide">
                            <FieldLabel required>Address line 1</FieldLabel>
                            <input
                              value={form.addressLine1 || ""}
                              onChange={(e) => set("addressLine1", e.target.value)}
                              maxLength={180}
                              required
                            />
                          </label>
                          <label className="is-wide">
                            Address line 2
                            <input
                              value={form.addressLine2 || ""}
                              onChange={(e) => set("addressLine2", e.target.value)}
                              maxLength={180}
                            />
                          </label>
                        </div>
                      </div>

                      <div className="profile-details-section">
                        <div className="profile-details-section-head">
                          <span className="profile-details-section-icon" aria-hidden>
                            <UsersRound size={14} strokeWidth={2.2} />
                          </span>
                          <h3>Emergency contact</h3>
                        </div>
                        <div className="profile-emergency-grid">
                          <label>
                            <FieldLabel required>Name</FieldLabel>
                            <input
                              value={form.emergencyContactName || ""}
                              onChange={(e) => set("emergencyContactName", e.target.value)}
                              maxLength={100}
                              required
                            />
                          </label>
                          <label>
                            <FieldLabel required>Mobile number</FieldLabel>
                            <PhoneInput
                              value={form.emergencyContactPhone || ""}
                              onChange={(val) => set("emergencyContactPhone", val)}
                              countries={countries}
                              country={form.country}
                              required
                            />
                          </label>
                          <label>
                            Relationship
                            <input
                              value={form.emergencyContactRelation || ""}
                              onChange={(e) => set("emergencyContactRelation", e.target.value)}
                              maxLength={60}
                            />
                          </label>
                        </div>
                      </div>
                      {sectionFooterActions("personal", canEditPersonal)}
                    </div>
                  ) : (
                    <div className="profile-read-grid">
                      <div className="profile-read-section">
                        <h3>
                          <span className="profile-section-icon" aria-hidden="true">
                            <UserRound size={13} strokeWidth={2.2} />
                          </span>
                          Basic information
                        </h3>
                        <div className="profile-read-grid-inner">
                          <ReadField label="Full name" value={displayValue(name)} />
                          <ReadField
                            label="Preferred name"
                            value={displayValue(meta.profile.preferredName)}
                            badge={!meta.profile.preferredName ? "Action needed" : undefined}
                            badgeTone="amber"
                          />
                          <ReadField
                            label="Date of birth"
                            value={displayDate(meta.profile.dateOfBirth)}
                          />
                          <ReadField
                            label="Gender"
                            value={displayLabel(meta.profile.gender, GENDER_LABELS)}
                          />
                        </div>
                      </div>

                      <div className="profile-read-section">
                        <h3>
                          <span className="profile-section-icon" aria-hidden="true">
                            <Mail size={13} strokeWidth={2.2} />
                          </span>
                          Contact information
                        </h3>
                        <div className="profile-read-grid-inner">
                          <ReadField
                            label="Work email"
                            value={displayValue(meta.email)}
                            badge="Primary"
                            badgeTone="blue"
                          />
                          <ReadField
                            label="Personal email"
                            value={displayValue(meta.profile.personalEmail)}
                          />
                          <ReadField
                            label="Contact number"
                            value={displayValue(meta.phone || meta.profile.phone)}
                          />
                          <ReadField
                            label="Alternate phone"
                            value={displayValue(meta.profile.alternatePhone)}
                          />
                          <ReadField
                            label="Nationality"
                            value={displayValue(meta.profile.nationality)}
                          />
                          <ReadField
                            label="Marital status"
                            value={optionLabel(meta.profile.maritalStatus, MARITAL_OPTIONS)}
                          />
                          <ReadField
                            label="Blood group"
                            value={displayValue(meta.profile.bloodGroup)}
                          />
                        </div>
                      </div>

                      <div className="profile-read-section">
                        <h3>
                          <span className="profile-section-icon" aria-hidden="true">
                            <MapPin size={13} strokeWidth={2.2} />
                          </span>
                          Address
                        </h3>
                        <div className="profile-read-grid-inner">
                          <ReadField
                            label="Country"
                            value={
                              findCountryOption(countries, meta.profile.country)?.name ||
                              displayValue(meta.profile.country)
                            }
                          />

                          <ReadField label="City" value={displayValue(meta.profile.city)} />
                          <ReadField label="State" value={displayValue(meta.profile.state)} />
                          <ReadField
                            label="Postal code"
                            value={displayValue(meta.profile.postalCode)}
                          />
                          <ReadField label="Address" value={displayValue(address)} wide />
                        </div>
                      </div>

                      <div className="profile-read-section">
                        <h3>
                          <span className="profile-section-icon" aria-hidden="true">
                            <UsersRound size={13} strokeWidth={2.2} />
                          </span>
                          Emergency contact
                        </h3>
                        <div className="profile-read-grid-inner">
                          <ReadField
                            label="Name"
                            value={displayValue(meta.profile.emergencyContactName)}
                          />
                          <ReadField
                            label="Relationship"
                            value={displayValue(meta.profile.emergencyContactRelation)}
                          />
                          <ReadField
                            label="Mobile number"
                            value={displayValue(meta.profile.emergencyContactPhone)}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </SettingsFold>
              </form>
            ) : null}

            {!viewingSection || viewingSection === "identity" ? (
              <form
                className={`profile-personal-form${editingSection === "identity" ? " is-editing" : " is-readonly"}`}
                onSubmit={(event) => {
                  if (editingSection !== "identity") {
                    event.preventDefault();
                    return;
                  }
                  void onSave(event);
                }}
              >
                <SettingsFold
                  title={viewingSection ? "" : "Identity details"}
                  openWhen={editingSection === "identity" || viewingSection === "identity"}
                >
                  {editingSection === "identity" ? (
                    <div className="profile-details-fields">
                      <div className="profile-section-verify-row">
                        <h3>Identity details</h3>
                        <VerificationHint status={meta.profile.identityVerificationStatus} />
                      </div>
                      <div className="grid-2">
                        <label>
                          Document type
                          <Select
                            value={form.identityDocumentType || ""}
                            onChange={(next) => {
                              set("identityDocumentType", next);
                              if (identityExpiryRule(next) === "none") {
                                set("identityExpiresOn", "");
                              }
                            }}
                            options={IDENTITY_DOCUMENT_OPTIONS}
                          />
                        </label>
                        <SensitiveField
                          fieldKey="profile.governmentId"
                          label="Document number"
                          value={form.governmentId || ""}
                          masked={
                            fieldIsMasked(masked, "profile.governmentId") &&
                            !revealedFields.has("profile.governmentId")
                          }
                          userId={meta.id}
                          canReveal={canReveal}
                          revealPath={revealPath}
                          emptyLabel={EMPTY_VALUE}
                          onRevealed={(value) => {
                            markRevealed("profile.governmentId");
                            set("governmentId", value);
                          }}
                        >
                          {(current, editable) => (
                            <input
                              value={current}
                              onChange={(e) => set("governmentId", e.target.value)}
                              maxLength={50}
                              disabled={!editable}
                            />
                          )}
                        </SensitiveField>
                      </div>
                      <div className="grid-2">
                        <label>
                          Issuing country
                          <CountrySelect
                            value={form.identityIssuingCountry || ""}
                            onChange={(next) => set("identityIssuingCountry", next)}
                          />
                        </label>
                        <div style={{ display: "grid", gap: "0.35rem" }}>
                          <label>
                            Expiry date
                            <input
                              type="date"
                              value={form.identityExpiresOn || ""}
                              onChange={(e) => set("identityExpiresOn", e.target.value)}
                              disabled={identityExpiryDisabled}
                              aria-disabled={identityExpiryDisabled}
                              required={identityExpiry === "required"}
                            />
                          </label>
                          {identityExpiryDisabled ? (
                            <small
                              style={{
                                color: "#64748b",
                                display: "block",
                                fontSize: "0.8rem",
                                lineHeight: 1.4,
                              }}
                            >
                              Expiry is not required for this document type.
                            </small>
                          ) : null}
                        </div>
                      </div>
                      {sectionFooterActions("identity", canEditIdentity)}
                    </div>
                  ) : (
                    <div className="profile-read-grid">
                      <div className="profile-read-section">
                        <h3>
                          <span className="profile-section-icon" aria-hidden="true">
                            <ShieldCheck size={13} strokeWidth={2.2} />
                          </span>
                          Identity details
                          <VerificationHint status={meta.profile.identityVerificationStatus} />
                        </h3>
                        <div className="profile-read-grid-inner">
                          <ReadField label="Document type" value={identityType} />
                          <ReadField
                            label="Document number"
                            alert={missing(meta.profile.governmentId)}
                          >
                            {sensitive(
                              "profile.governmentId",
                              "Document number",
                              meta.profile.governmentId,
                            )}
                          </ReadField>
                          <ReadField
                            label="Issuing country"
                            value={displayValue(meta.profile.identityIssuingCountry)}
                          />
                          <ReadField
                            label="Expiry date"
                            value={displayDate(meta.profile.identityExpiresOn)}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </SettingsFold>
              </form>
            ) : null}

            {!viewingSection || viewingSection === "bank" ? (
              <form
                className={`profile-personal-form${editingSection === "bank" ? " is-editing" : " is-readonly"}`}
                onSubmit={(event) => {
                  if (editingSection !== "bank") {
                    event.preventDefault();
                    return;
                  }
                  void onSave(event);
                }}
              >
                <SettingsFold
                  title={viewingSection ? "" : "Bank details"}
                  openWhen={editingSection === "bank" || viewingSection === "bank"}
                >
                  {editingSection === "bank" ? (
                    <div className="profile-details-fields">
                      <div className="profile-section-verify-row">
                        <h3>Bank details</h3>
                        <VerificationHint status={meta.profile.bankVerificationStatus} />
                      </div>
                      <div className="grid-2">
                        <label>
                          Account holder name
                          <input
                            value={form.bankAccountHolderName || ""}
                            onChange={(e) => set("bankAccountHolderName", e.target.value)}
                            maxLength={100}
                          />
                        </label>
                        <label>
                          Bank name
                          <input
                            value={form.bankName || ""}
                            onChange={(e) => set("bankName", e.target.value)}
                            maxLength={100}
                          />
                        </label>
                      </div>
                      <div className="grid-2">
                        <SensitiveField
                          fieldKey="profile.bankAccountNumber"
                          label="Account number"
                          value={form.bankAccountNumber || ""}
                          masked={
                            fieldIsMasked(masked, "profile.bankAccountNumber") &&
                            !revealedFields.has("profile.bankAccountNumber")
                          }
                          userId={meta.id}
                          canReveal={canReveal}
                          revealPath={revealPath}
                          emptyLabel={EMPTY_VALUE}
                          onRevealed={(value) => {
                            markRevealed("profile.bankAccountNumber");
                            set("bankAccountNumber", value);
                          }}
                        >
                          {(current, editable) => (
                            <input
                              value={current}
                              onChange={(e) => set("bankAccountNumber", e.target.value)}
                              maxLength={50}
                              disabled={!editable}
                            />
                          )}
                        </SensitiveField>
                        <SensitiveField
                          fieldKey="profile.bankCode"
                          label="IFSC / bank code"
                          value={form.bankCode || ""}
                          masked={
                            fieldIsMasked(masked, "profile.bankCode") &&
                            !revealedFields.has("profile.bankCode")
                          }
                          userId={meta.id}
                          canReveal={canReveal}
                          revealPath={revealPath}
                          emptyLabel={EMPTY_VALUE}
                          onRevealed={(value) => {
                            markRevealed("profile.bankCode");
                            set("bankCode", value);
                          }}
                        >
                          {(current, editable) => (
                            <input
                              value={current}
                              onChange={(e) => set("bankCode", e.target.value)}
                              maxLength={30}
                              disabled={!editable}
                            />
                          )}
                        </SensitiveField>
                      </div>
                      <div className="grid-2">
                        <label>
                          Branch
                          <input
                            value={form.bankBranch || ""}
                            onChange={(e) => set("bankBranch", e.target.value)}
                            maxLength={100}
                          />
                        </label>
                        <label>
                          Account type
                          <Select
                            value={form.bankAccountType || ""}
                            onChange={(next) => set("bankAccountType", next)}
                            options={BANK_ACCOUNT_TYPE_OPTIONS}
                          />
                        </label>
                      </div>
                      {sectionFooterActions("bank", canEditBank)}
                    </div>
                  ) : (
                    <div className="profile-read-grid">
                      <div className="profile-read-section">
                        <h3>
                          <span className="profile-section-icon" aria-hidden="true">
                            <Landmark size={13} strokeWidth={2.2} />
                          </span>
                          Bank details
                          <VerificationHint status={meta.profile.bankVerificationStatus} />
                        </h3>
                        <div className="profile-read-grid-inner">
                          <ReadField
                            label="Account holder name"
                            value={displayValue(meta.profile.bankAccountHolderName)}
                          />
                          <ReadField
                            label="Bank name"
                            value={displayValue(meta.profile.bankName)}
                          />
                          <ReadField
                            label="Account number"
                            alert={missing(meta.profile.bankAccountNumber)}
                          >
                            {sensitive(
                              "profile.bankAccountNumber",
                              "Account number",
                              meta.profile.bankAccountNumber,
                            )}
                          </ReadField>
                          <ReadField
                            label="IFSC / bank code"
                            alert={missing(meta.profile.bankCode)}
                          >
                            {sensitive(
                              "profile.bankCode",
                              "IFSC / bank code",
                              meta.profile.bankCode,
                            )}
                          </ReadField>
                          <ReadField label="Branch" value={displayValue(meta.profile.bankBranch)} />
                          <ReadField
                            label="Account type"
                            value={optionLabel(
                              meta.profile.bankAccountType,
                              BANK_ACCOUNT_TYPE_OPTIONS,
                            )}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </SettingsFold>
              </form>
            ) : null}

            {!viewingSection || viewingSection === "statutory" ? (
              <form
                className={`profile-personal-form${editingSection === "statutory" ? " is-editing" : " is-readonly"}`}
                onSubmit={(event) => {
                  if (editingSection !== "statutory") {
                    event.preventDefault();
                    return;
                  }
                  void onSave(event);
                }}
              >
                <SettingsFold
                  title={viewingSection ? "" : "Statutory details"}
                  openWhen={editingSection === "statutory" || viewingSection === "statutory"}
                >
                  {editingSection === "statutory" ? (
                    <div className="profile-details-fields">
                      <div className="grid-2">
                        <SensitiveField
                          fieldKey="profile.taxIdentifier"
                          label="PAN / tax identifier"
                          value={form.taxIdentifier || ""}
                          masked={
                            fieldIsMasked(masked, "profile.taxIdentifier") &&
                            !revealedFields.has("profile.taxIdentifier")
                          }
                          userId={meta.id}
                          canReveal={canReveal}
                          revealPath={revealPath}
                          emptyLabel={EMPTY_VALUE}
                          onRevealed={(value) => {
                            markRevealed("profile.taxIdentifier");
                            set("taxIdentifier", value);
                          }}
                        >
                          {(current, editable) => (
                            <input
                              value={current}
                              onChange={(e) => set("taxIdentifier", e.target.value)}
                              maxLength={50}
                              disabled={!editable}
                            />
                          )}
                        </SensitiveField>
                        <SensitiveField
                          fieldKey="profile.uan"
                          label="UAN"
                          value={form.uan || ""}
                          masked={
                            fieldIsMasked(masked, "profile.uan") &&
                            !revealedFields.has("profile.uan")
                          }
                          userId={meta.id}
                          canReveal={canReveal}
                          revealPath={revealPath}
                          emptyLabel={EMPTY_VALUE}
                          onRevealed={(value) => {
                            markRevealed("profile.uan");
                            set("uan", value);
                          }}
                        >
                          {(current, editable) => (
                            <input
                              value={current}
                              onChange={(e) => set("uan", e.target.value)}
                              maxLength={50}
                              disabled={!editable}
                            />
                          )}
                        </SensitiveField>
                      </div>
                      <div className="grid-2">
                        <SensitiveField
                          fieldKey="profile.pfNumber"
                          label="PF number"
                          value={form.pfNumber || ""}
                          masked={
                            fieldIsMasked(masked, "profile.pfNumber") &&
                            !revealedFields.has("profile.pfNumber")
                          }
                          userId={meta.id}
                          canReveal={canReveal}
                          revealPath={revealPath}
                          emptyLabel={EMPTY_VALUE}
                          onRevealed={(value) => {
                            markRevealed("profile.pfNumber");
                            set("pfNumber", value);
                          }}
                        >
                          {(current, editable) => (
                            <input
                              value={current}
                              onChange={(e) => set("pfNumber", e.target.value)}
                              maxLength={50}
                              disabled={!editable}
                            />
                          )}
                        </SensitiveField>
                        <SensitiveField
                          fieldKey="profile.esicNumber"
                          label="ESIC number"
                          value={form.esicNumber || ""}
                          masked={
                            fieldIsMasked(masked, "profile.esicNumber") &&
                            !revealedFields.has("profile.esicNumber")
                          }
                          userId={meta.id}
                          canReveal={canReveal}
                          revealPath={revealPath}
                          emptyLabel={EMPTY_VALUE}
                          onRevealed={(value) => {
                            markRevealed("profile.esicNumber");
                            set("esicNumber", value);
                          }}
                        >
                          {(current, editable) => (
                            <input
                              value={current}
                              onChange={(e) => set("esicNumber", e.target.value)}
                              maxLength={50}
                              disabled={!editable}
                            />
                          )}
                        </SensitiveField>
                      </div>
                      {sectionFooterActions("statutory", canEditStatutory)}
                    </div>
                  ) : (
                    <div className="profile-read-grid">
                      <div className="profile-read-section">
                        <h3>
                          <span className="profile-section-icon" aria-hidden="true">
                            <FileText size={13} strokeWidth={2.2} />
                          </span>
                          Statutory details
                        </h3>
                        <div className="profile-read-grid-inner">
                          <ReadField label="Country" value={countryName} />
                          <ReadField
                            label="PAN / tax identifier"
                            alert={missing(meta.profile.taxIdentifier)}
                          >
                            {sensitive(
                              "profile.taxIdentifier",
                              "PAN / tax identifier",
                              meta.profile.taxIdentifier,
                            )}
                          </ReadField>
                          <ReadField label="UAN" alert={missing(meta.profile.uan)}>
                            {sensitive("profile.uan", "UAN", meta.profile.uan)}
                          </ReadField>
                          <ReadField label="PF number" alert={missing(meta.profile.pfNumber)}>
                            {sensitive("profile.pfNumber", "PF number", meta.profile.pfNumber)}
                          </ReadField>
                          <ReadField label="ESIC number" alert={missing(meta.profile.esicNumber)}>
                            {sensitive(
                              "profile.esicNumber",
                              "ESIC number",
                              meta.profile.esicNumber,
                            )}
                          </ReadField>
                        </div>
                      </div>
                    </div>
                  )}
                </SettingsFold>
              </form>
            ) : null}

            {viewingSection === "documents" ? (
              <div className="profile-documents-page">
                <OrgEmployeeDocuments
                  nested
                  showToolbar
                  emptyLabel={EMPTY_VALUE}
                  canEdit={canManageDocuments}
                  endpointBase="/api/org/me/profile/documents"
                  initialTypes={meta.documentTypes}
                  onDocumentsChange={onDocumentsChange}
                />
                <div className="profile-form-footer-actions profile-documents-footer">
                  <div className="profile-form-footer-end">
                    <Button
                      type="button"
                      variant="ghost"
                      className="profile-fold-action profile-cancel-button"
                      onClick={() => setViewingSection(null)}
                    >
                      Done
                    </Button>
                  </div>
                </div>
              </div>
            ) : !viewingSection ? (
              <SettingsFold title="Documents">
                <OrgEmployeeDocuments
                  nested
                  showToolbar
                  emptyLabel={EMPTY_VALUE}
                  canEdit={canManageDocuments}
                  endpointBase="/api/org/me/profile/documents"
                  initialTypes={meta.documentTypes}
                  onDocumentsChange={onDocumentsChange}
                />
              </SettingsFold>
            ) : null}
          </div>
        </>
      )}
    </div>
  );
}
