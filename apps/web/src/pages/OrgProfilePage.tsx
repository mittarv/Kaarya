import { Link } from "react-router-dom";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CircleAlert, Mail, MapPin, Pencil, UserRound, UsersRound } from "lucide-react";
import { api } from "../lib/api";
import { readUser, saveSession, getToken, orgSlugFromUser } from "../lib/auth";
import { useAppSnackbar } from "../lib/app-snackbar";
import { submitHandler } from "../lib/catalog";
import { dialCodeForCountry, findCountryOption } from "../lib/country-options";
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
import type { EmployeeDocument, EmployeeDocumentType, PersonRecord } from "../lib/types";
import Button from "../ui/Button";
import Callout from "../ui/Callout";
import FieldLabel from "../ui/FieldLabel";
import LoadingMark from "../ui/LoadingMark";
import LogoControl from "../ui/LogoControl";
import OrgEmployeeDocuments from "../ui/OrgEmployeeDocuments";
import { PersonAvatar } from "../ui/PersonAvatar";
import Select, { GENDER_OPTIONS } from "../ui/Select";
import CountrySelect from "../ui/CountrySelect";
import PhoneDialField from "../ui/PhoneDialField";
import SensitiveField, { fieldIsMasked } from "../ui/SensitiveField";
import SettingsFold from "../ui/SettingsFold";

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
  pendingProfileChange?: { id: string; section: string; createdAt: string } | null;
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

function ReadField({
  label,
  value,
  wide,
  alert,
  children,
}: {
  label: string;
  value?: string;
  wide?: boolean;
  alert?: boolean;
  children?: ReactNode;
}) {
  const empty = alert ?? (!children && (!value || value === EMPTY_VALUE));
  return (
    <div className={`profile-read-field${empty ? " is-empty" : ""}${wide ? " is-wide" : ""}`}>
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
      <span className="profile-read-value">{children || value || EMPTY_VALUE}</span>
    </div>
  );
}

export default function OrgProfilePage({
  roleName,
  onUserNameChange,
  onDirtyChange,
}: {
  roleName?: string;
  permissions?: string[];
  onUserNameChange?: (name: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { showError, showSuccess } = useAppSnackbar();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const [meta, setMeta] = useState<SelfProfile | null>(null);
  const [editingSection, setEditingSection] = useState<
    "personal" | "identity" | "bank" | "statutory" | "job" | null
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
  const phoneDial = dialCodeForCountry(countries, form.country);
  const postalLabel = selectedCountry?.postalLabel || "Postal code";
  const revealPath = "/api/org/me/profile/reveal-field";

  const onCountryChange = (next: string) => {
    setForm((current) => ({ ...current, country: next }));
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
      workLocation: data.workLocation || "",
      employmentType: data.employmentType || "",
    };
    setMeta(data);
    setForm(next);
    setSnapshot(next);
    setEditingSection(null);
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
      editingSection === "job"
        ? {
            section: "job" as const,
            workLocation: form.workLocation || null,
            employmentType: form.employmentType || null,
          }
        : editingSection === "identity"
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
        data: { firstName?: string; lastName?: string; email?: string; phone?: string | null };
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
  const employmentType = displayValue(meta.employmentType);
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
  const canManageDocuments = Boolean(meta.permissions?.canManageDocuments);
  const missing = (value: string | null | undefined) => !value?.trim();
  const sectionEdit = (
    section: "personal" | "identity" | "bank" | "statutory" | "job",
    canEdit: boolean,
  ) => {
    if (!canEdit || editingSection === section) return null;
    return (
      <Button
        type="button"
        variant="ghost"
        className="profile-fold-action"
        onClick={() => setEditingSection(section)}
      >
        <Pencil size={14} strokeWidth={2.2} aria-hidden />
        Edit
      </Button>
    );
  };

  const sectionFooterActions = (
    section: "personal" | "identity" | "bank" | "statutory" | "job",
    canEdit: boolean,
  ) => {
    if (!canEdit || editingSection !== section) return null;
    return (
      <div className="profile-form-footer-actions">
        <Button
          type="button"
          variant="ghost"
          className="profile-fold-action profile-cancel-button"
          onClick={discardEdits}
          disabled={saving}
        >
          Cancel
        </Button>
        <Button type="submit" className="profile-fold-action profile-save-button" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </Button>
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

  return (
    <div className="org-stack profile-page">
      <header className="app-hero profile-page-head">
        <div>
          <p className="eyebrow">
            <Link to={orgPath(slug, "")}>Dashboard</Link>
            <span aria-hidden> / </span>
            Profile
          </p>
          <h1>Profile</h1>
        </div>
      </header>

      {meta.profileComplete === false && meta.missingFields?.length ? (
        <Callout title="Complete your profile" items={meta.missingFields}>
          {editingSection
            ? "Fill these required fields, then save."
            : "A few required personal details are still empty. Open Personal details and choose Edit to add them."}
        </Callout>
      ) : null}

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
              <h2>{name}</h2>
              <span
                className={`status-pill${meta.employmentStatus === "active" ? "" : " is-attention"}`}
              >
                {status}
              </span>
              {employmentType !== EMPTY_VALUE ? (
                <span className="profile-chip">{employmentType}</span>
              ) : null}
            </div>
            {preferred ? <p className="profile-preferred">Preferred name · {preferred}</p> : null}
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
            <dd className={department === EMPTY_VALUE ? "is-empty" : undefined}>{department}</dd>
          </div>
          <div>
            <dt>Reporting manager</dt>
            <dd className={manager === EMPTY_VALUE ? "is-empty" : undefined}>{manager}</dd>
          </div>
        </dl>
      </section>

      {meta.pendingProfileChange ? (
        <p className="hint">
          Your {meta.pendingProfileChange.section} update is pending approval. The current profile
          stays unchanged until an administrator approves it.
        </p>
      ) : null}

      <form
        className={`profile-personal-form${editingSection === "job" ? " is-editing" : " is-readonly"}`}
        onSubmit={(event) => {
          if (editingSection !== "job") {
            event.preventDefault();
            return;
          }
          void onSave(event);
        }}
      >
        <SettingsFold
          title="Job details"
          defaultOpen
          openWhen={editingSection === "job"}
          actions={sectionEdit("job", canEditJob)}
        >
          {editingSection === "job" ? (
            <div className="profile-details-fields">
              <div className="profile-read-grid">
                <ReadField label="Employee ID" value={displayValue(meta.employeeNumber)} />
                <ReadField label="Employee status" value={status} />
                <ReadField label="Date of joining" value={displayDate(meta.joinedOn)} />
                <ReadField label="Date of confirmation" value={displayDate(meta.confirmedOn)} />
                <ReadField label="Department" value={department} />
                <ReadField label="Job role" value={role} />
                <ReadField label="Job level" value={displayValue(meta.salaryGrade?.name)} />
                <label>
                  <FieldLabel>Employment type</FieldLabel>
                  <Select
                    value={form.employmentType}
                    onChange={(next) => set("employmentType", next)}
                    placeholder="Not set"
                    options={[
                      { value: "", label: "Not set" },
                      { value: "User", label: "User" },
                      { value: "Full-time", label: "Full time" },
                      { value: "Part-time", label: "Part time" },
                      { value: "Intern", label: "Intern" },
                      { value: "Contract", label: "Contract" },
                    ]}
                  />
                </label>
                <ReadField
                  label="Cost center"
                  value={displayValue(meta.currentCostCenter?.center.name)}
                />
                <ReadField
                  label="Revenue center"
                  value={displayValue(meta.currentRevenueCenter?.center.name)}
                />
                <ReadField label="Reporting manager" value={manager} />
                <ReadField label="Entity / company" value={displayValue(meta.company?.name)} />
                <label>
                  <FieldLabel>Work location</FieldLabel>
                  <input
                    value={form.workLocation}
                    onChange={(e) => set("workLocation", e.target.value)}
                    placeholder="Office / city"
                  />
                </label>
              </div>
              {sectionFooterActions("job", canEditJob)}
            </div>
          ) : (
            <div className="profile-read-grid">
              <ReadField label="Employee ID" value={displayValue(meta.employeeNumber)} />
              <ReadField label="Employee status" value={status} />
              <ReadField label="Date of joining" value={displayDate(meta.joinedOn)} />
              <ReadField label="Date of confirmation" value={displayDate(meta.confirmedOn)} />
              <ReadField label="Department" value={department} />
              <ReadField label="Job role" value={role} />
              <ReadField label="Job level" value={displayValue(meta.salaryGrade?.name)} />
              <ReadField label="Employment type" value={employmentType} />
              <ReadField
                label="Cost center"
                value={displayValue(meta.currentCostCenter?.center.name)}
              />
              <ReadField
                label="Revenue center"
                value={displayValue(meta.currentRevenueCenter?.center.name)}
              />
              <ReadField label="Reporting manager" value={manager} />
              <ReadField label="Entity / company" value={displayValue(meta.company?.name)} />
              <ReadField label="Work location" value={displayValue(meta.workLocation)} />
            </div>
          )}
        </SettingsFold>
      </form>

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
          title="Personal details"
          openWhen={editingSection === "personal" || meta.profileComplete === false}
          actions={sectionEdit("personal", canEditPersonal)}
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
                          required
                        />
                      </label>
                      <label>
                        <FieldLabel required>Last name</FieldLabel>
                        <input
                          value={form.lastName || ""}
                          onChange={(e) => set("lastName", e.target.value)}
                          required
                        />
                      </label>
                      <label>
                        Preferred name
                        <input
                          value={form.preferredName || ""}
                          onChange={(e) => set("preferredName", e.target.value)}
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
                    />
                  </label>
                  <label>
                    <FieldLabel required>Contact number</FieldLabel>
                    <PhoneDialField
                      value={form.phone || ""}
                      onChange={(next) => set("phone", next)}
                      suggestedDial={phoneDial}
                      required
                    />
                  </label>
                  <label>
                    Alternate phone
                    <PhoneDialField
                      value={form.alternatePhone || ""}
                      onChange={(next) => set("alternatePhone", next)}
                      suggestedDial={phoneDial}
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
                    <CountrySelect value={form.country || ""} onChange={onCountryChange} required />
                  </label>
                  <label>
                    {postalLabel}
                    <input
                      value={form.postalCode || ""}
                      onChange={(e) => set("postalCode", e.target.value)}
                      placeholder={selectedCountry?.postalHint || postalLabel}
                    />
                  </label>
                  <label>
                    <FieldLabel required>City</FieldLabel>
                    <input
                      value={form.city || ""}
                      onChange={(e) => set("city", e.target.value)}
                      required
                    />
                  </label>
                  <label>
                    State
                    <input
                      value={form.state || ""}
                      onChange={(e) => set("state", e.target.value)}
                    />
                  </label>
                  <label className="is-wide">
                    <FieldLabel required>Address line 1</FieldLabel>
                    <input
                      value={form.addressLine1 || ""}
                      onChange={(e) => set("addressLine1", e.target.value)}
                      required
                    />
                  </label>
                  <label className="is-wide">
                    Address line 2
                    <input
                      value={form.addressLine2 || ""}
                      onChange={(e) => set("addressLine2", e.target.value)}
                    />
                  </label>
                </div>
                <label className="row-check">
                  <input
                    type="checkbox"
                    onChange={(event) => {
                      if (!event.target.checked) return;
                      setForm((current) => ({
                        ...current,
                        permanentAddressLine1: current.addressLine1,
                        permanentAddressLine2: current.addressLine2,
                        permanentCity: current.city,
                        permanentState: current.state,
                        permanentPostalCode: current.postalCode,
                        permanentCountry: current.country,
                      }));
                    }}
                  />
                  Same as above
                </label>
                <div className="profile-edit-grid">
                  <label className="is-wide">
                    Permanent address line 1
                    <input
                      value={form.permanentAddressLine1 || ""}
                      onChange={(e) => set("permanentAddressLine1", e.target.value)}
                    />
                  </label>
                  <label className="is-wide">
                    Permanent address line 2
                    <input
                      value={form.permanentAddressLine2 || ""}
                      onChange={(e) => set("permanentAddressLine2", e.target.value)}
                    />
                  </label>
                  <label>
                    City
                    <input
                      value={form.permanentCity || ""}
                      onChange={(e) => set("permanentCity", e.target.value)}
                    />
                  </label>
                  <label>
                    State
                    <input
                      value={form.permanentState || ""}
                      onChange={(e) => set("permanentState", e.target.value)}
                    />
                  </label>
                  <label>
                    Postal code
                    <input
                      value={form.permanentPostalCode || ""}
                      onChange={(e) => set("permanentPostalCode", e.target.value)}
                    />
                  </label>
                  <label>
                    Country
                    <CountrySelect
                      value={form.permanentCountry || ""}
                      onChange={(next) => set("permanentCountry", next)}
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
                      required
                    />
                  </label>
                  <label>
                    <FieldLabel required>Mobile number</FieldLabel>
                    <PhoneDialField
                      value={form.emergencyContactPhone || ""}
                      onChange={(next) => set("emergencyContactPhone", next)}
                      suggestedDial={phoneDial}
                      required
                    />
                  </label>
                  <label>
                    Relationship
                    <input
                      value={form.emergencyContactRelation || ""}
                      onChange={(e) => set("emergencyContactRelation", e.target.value)}
                    />
                  </label>
                </div>
              </div>
              {sectionFooterActions("personal", canEditPersonal)}
            </div>
          ) : (
            <div className="profile-read-grid">
              <div className="profile-read-section">
                <h3>Basic information</h3>
                <div className="profile-read-grid-inner">
                  <ReadField label="Full name" value={displayValue(name)} />
                  <ReadField
                    label="Preferred name"
                    value={displayValue(meta.profile.preferredName)}
                  />
                  <ReadField label="Date of birth" value={displayDate(meta.profile.dateOfBirth)} />
                  <ReadField
                    label="Gender"
                    value={displayLabel(meta.profile.gender, GENDER_LABELS)}
                  />
                </div>
              </div>

              <div className="profile-read-section">
                <h3>Contact information</h3>
                <div className="profile-read-grid-inner">
                  <ReadField label="Work email" value={displayValue(meta.email)} />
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
                  <ReadField label="Nationality" value={displayValue(meta.profile.nationality)} />
                  <ReadField
                    label="Marital status"
                    value={optionLabel(meta.profile.maritalStatus, MARITAL_OPTIONS)}
                  />
                  <ReadField label="Blood group" value={displayValue(meta.profile.bloodGroup)} />
                </div>
              </div>

              <div className="profile-read-section">
                <h3>Address</h3>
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
                  <ReadField label="Postal code" value={displayValue(meta.profile.postalCode)} />
                  <ReadField label="Address" value={displayValue(address)} wide />
                </div>
              </div>

              <div className="profile-read-section">
                <h3>Emergency contact</h3>
                <div className="profile-read-grid-inner">
                  <ReadField label="Name" value={displayValue(meta.profile.emergencyContactName)} />
                  <ReadField
                    label="Mobile number"
                    value={displayValue(meta.profile.emergencyContactPhone)}
                  />
                  <ReadField
                    label="Relationship"
                    value={displayValue(meta.profile.emergencyContactRelation)}
                  />
                </div>
              </div>
            </div>
          )}
        </SettingsFold>
      </form>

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
          title="Identity details"
          openWhen={editingSection === "identity"}
          actions={sectionEdit("identity", canEditIdentity)}
        >
          {editingSection === "identity" ? (
            <div className="profile-details-fields">
              <div className="grid-2">
                <label>
                  Document type
                  <Select
                    value={form.identityDocumentType || ""}
                    onChange={(next) => {
                      set("identityDocumentType", next);
                      if (identityExpiryRule(next) === "none") set("identityExpiresOn", "");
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
                <label>
                  Expiry date
                  <input
                    type="date"
                    value={
                      identityExpiryRule(form.identityDocumentType) === "none"
                        ? ""
                        : form.identityExpiresOn || ""
                    }
                    disabled={identityExpiryRule(form.identityDocumentType) === "none"}
                    required={identityExpiryRule(form.identityDocumentType) === "required"}
                    onChange={(e) => set("identityExpiresOn", e.target.value)}
                  />
                </label>
              </div>
              <ReadField
                label="Verification status"
                value={optionLabel(
                  meta.profile.identityVerificationStatus,
                  VERIFICATION_STATUS_OPTIONS,
                )}
              />
              {sectionFooterActions("identity", canEditIdentity)}
            </div>
          ) : (
            <div className="profile-read-grid">
              <ReadField label="Document type" value={identityType} />
              <ReadField label="Document number" alert={missing(meta.profile.governmentId)}>
                {sensitive("profile.governmentId", "Document number", meta.profile.governmentId)}
              </ReadField>
              <ReadField
                label="Issuing country"
                value={displayValue(meta.profile.identityIssuingCountry)}
              />
              <ReadField label="Expiry date" value={displayDate(meta.profile.identityExpiresOn)} />
              <ReadField
                label="Verification status"
                value={optionLabel(
                  meta.profile.identityVerificationStatus,
                  VERIFICATION_STATUS_OPTIONS,
                )}
              />
            </div>
          )}
        </SettingsFold>
      </form>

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
          title="Bank details"
          openWhen={editingSection === "bank"}
          actions={sectionEdit("bank", canEditBank)}
        >
          {editingSection === "bank" ? (
            <div className="profile-details-fields">
              <div className="grid-2">
                <label>
                  Account holder name
                  <input
                    value={form.bankAccountHolderName || ""}
                    onChange={(e) => set("bankAccountHolderName", e.target.value)}
                  />
                </label>
                <label>
                  Bank name
                  <input
                    value={form.bankName || ""}
                    onChange={(e) => set("bankName", e.target.value)}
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
              <ReadField
                label="Verification status"
                value={optionLabel(
                  meta.profile.bankVerificationStatus,
                  VERIFICATION_STATUS_OPTIONS,
                )}
              />
              {sectionFooterActions("bank", canEditBank)}
            </div>
          ) : (
            <div className="profile-read-grid">
              <ReadField
                label="Account holder name"
                value={displayValue(meta.profile.bankAccountHolderName)}
              />
              <ReadField label="Bank name" value={displayValue(meta.profile.bankName)} />
              <ReadField label="Account number" alert={missing(meta.profile.bankAccountNumber)}>
                {sensitive(
                  "profile.bankAccountNumber",
                  "Account number",
                  meta.profile.bankAccountNumber,
                )}
              </ReadField>
              <ReadField label="IFSC / bank code" alert={missing(meta.profile.bankCode)}>
                {sensitive("profile.bankCode", "IFSC / bank code", meta.profile.bankCode)}
              </ReadField>
              <ReadField label="Branch" value={displayValue(meta.profile.bankBranch)} />
              <ReadField
                label="Account type"
                value={optionLabel(meta.profile.bankAccountType, BANK_ACCOUNT_TYPE_OPTIONS)}
              />
              <ReadField
                label="Verification status"
                value={optionLabel(
                  meta.profile.bankVerificationStatus,
                  VERIFICATION_STATUS_OPTIONS,
                )}
              />
            </div>
          )}
        </SettingsFold>
      </form>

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
          title="Statutory details"
          openWhen={editingSection === "statutory"}
          actions={sectionEdit("statutory", canEditStatutory)}
        >
          {editingSection === "statutory" ? (
            <div className="profile-details-fields">
              <div className="grid-2">
                <SensitiveField
                  fieldKey="profile.taxIdentifier"
                  label="PAN"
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
                      required
                      minLength={5}
                      disabled={!editable}
                    />
                  )}
                </SensitiveField>
                <SensitiveField
                  fieldKey="profile.uan"
                  label="UAN"
                  value={form.uan || ""}
                  masked={
                    fieldIsMasked(masked, "profile.uan") && !revealedFields.has("profile.uan")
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
                      disabled={!editable}
                    />
                  )}
                </SensitiveField>
              </div>
              {sectionFooterActions("statutory", canEditStatutory)}
            </div>
          ) : (
            <div className="profile-read-grid">
              <ReadField label="Country" value={countryName} />
              <ReadField label="PAN / tax identifier" alert={missing(meta.profile.taxIdentifier)}>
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
                {sensitive("profile.esicNumber", "ESIC number", meta.profile.esicNumber)}
              </ReadField>
            </div>
          )}
        </SettingsFold>
      </form>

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
    </div>
  );
}
