import { isDialCodeOnlyPhone, type CountryOption } from "./country-options";
import { validateMobileNumber } from "./profile-contact";
import { resolveIdentityDocumentTypeValue } from "./profile-display";
import type {
  CustomFieldLayoutItem,
  CustomFieldSection,
  ProfileSectionChangeStatus,
} from "./types";

export const PROFILE_INPUT_CLASS = "employee-profile-input";
export const SENSITIVE_INSET_CLASS = "sensitive-reveal-btn is-inset";
export const SENSITIVE_INSET_WRAP_CLASS = "employee-profile-control sensitive-field-inset";

export const revealAccessibleName = (label: string, revealed: boolean) =>
  revealed ? `Hide ${label}` : `Reveal ${label}`;

export const PROFILE_SECTION_IDS = [
  "job",
  "personal",
  "identity",
  "bank",
  "documents",
  "payslips",
  "custom",
  "attendance",
  "leave",
  "claims",
  "exit",
] as const;

export type ProfileSectionId = (typeof PROFILE_SECTION_IDS)[number];

export type ProfileSection = {
  id: ProfileSectionId;
  label: string;
  group: "Information" | "Additional" | "History";
};

export const PROFILE_SECTIONS: readonly ProfileSection[] = [
  { id: "job", label: "Job Details", group: "Information" },
  { id: "personal", label: "Personal Details", group: "Information" },
  { id: "identity", label: "Identity Details", group: "Information" },
  { id: "bank", label: "Bank and social security details", group: "Additional" },
  { id: "documents", label: "Other Documents", group: "Additional" },
  { id: "payslips", label: "Payslips", group: "Additional" },
  { id: "custom", label: "Custom fields", group: "Additional" },
  { id: "attendance", label: "Attendance", group: "History" },
  { id: "leave", label: "Leave", group: "History" },
  { id: "claims", label: "Claims", group: "History" },
  { id: "exit", label: "Exit case", group: "History" },
];

/** Read-only history sections, shown only on an offboarded employee's record. */
export const HISTORY_SECTION_IDS: ReadonlySet<ProfileSectionId> = new Set([
  "attendance",
  "leave",
  "claims",
  "exit",
]);

const JOB_FIELDS = [
  "Employee ID",
  "Work email",
  "Job title",
  "Department",
  "Business unit",
  "Level / Grade",
  "Shift",
  "Legal entity",
  "Employment type",
  "Status",
  "Joining date",
  "Reporting manager",
  "Work location",
  "Work type",
  "Secondary work location",
] as const;

const PENDING_JOB_FIELDS = [
  "First name",
  "Last name",
  "Employee ID",
  "Work email",
  "Job title",
  "Department",
] as const;

const PERSONAL_FIELDS = [
  "First name",
  "Last name",
  "Phone",
  "Preferred name",
  "Date of birth",
  "Gender",
  "Nationality",
  "Marital status",
  "Personal email",
  "Blood group",
  "Alternate phone",
  "Address line 1",
  "Address line 2",
  "City",
  "State",
  "Postal code",
  "Country",
  "Permanent address line 1",
  "Permanent address line 2",
  "Permanent city",
  "Permanent state",
  "Permanent postal code",
  "Permanent country",
  "Emergency contact name",
  "Relationship",
  "Mobile number",
] as const;

const IDENTITY_FIELDS = [
  "Document type",
  "Document number",
  "Issuing country",
  "Expiry date",
  "Verification status",
] as const;

const BANK_FIELDS = [
  "Account holder name",
  "Bank name",
  "Account number",
  "IFSC / bank code",
  "Branch",
  "Account type",
  "Verification status",
] as const;

const STATUTORY_FIELDS = ["PAN / tax identifier", "UAN", "PF number", "ESIC number"] as const;

const JOB_KEYS_EMPLOYED = [
  "employeeNumber",
  "departmentId",
  "designationId",
  "businessUnitId",
  "businessUnitCustom",
  "salaryGradeId",
  "shiftTypeId",
  "legalEntityId",
  "reportsToMembershipId",
  "employmentType",
  "employmentStatus",
  "joinedOn",
  "workType",
  "primaryWorkLocation",
  "secondaryWorkLocation",
] as const;

const JOB_KEYS_PENDING = [
  "firstName",
  "lastName",
  "employeeNumber",
  "email",
  "departmentId",
  "designationId",
] as const;

const PERSONAL_KEYS = [
  "firstName",
  "lastName",
  "phone",
  "preferredName",
  "alternatePhone",
  "dateOfBirth",
  "gender",
  "nationality",
  "maritalStatus",
  "personalEmail",
  "bloodGroup",
  "emergencyContactName",
  "emergencyContactPhone",
  "emergencyContactRelation",
  "addressLine1",
  "addressLine2",
  "city",
  "state",
  "postalCode",
  "country",
  "permanentAddressLine1",
  "permanentAddressLine2",
  "permanentCity",
  "permanentState",
  "permanentPostalCode",
  "permanentCountry",
] as const;

const IDENTITY_KEYS = [
  "identityDocumentType",
  "identityDocumentOtherType",
  "governmentId",
  "identityIssuingCountry",
  "identityExpiresOn",
  "identityVerificationStatus",
] as const;

const BANK_KEYS = [
  "bankAccountHolderName",
  "bankName",
  "bankAccountNumber",
  "bankCode",
  "bankBranch",
  "bankAccountType",
  "bankVerificationStatus",
] as const;

const STATUTORY_KEYS = ["taxIdentifier", "uan", "pfNumber", "esicNumber"] as const;

const SENSITIVE_KEYS: Record<string, string> = {
  phone: "phone",
  alternatePhone: "profile.alternatePhone",
  dateOfBirth: "profile.dateOfBirth",
  personalEmail: "profile.personalEmail",
  addressLine1: "profile.addressLine1",
  addressLine2: "profile.addressLine2",
  city: "profile.city",
  state: "profile.state",
  postalCode: "profile.postalCode",
  emergencyContactName: "profile.emergencyContactName",
  emergencyContactPhone: "profile.emergencyContactPhone",
  bankAccountNumber: "profile.bankAccountNumber",
  bankCode: "profile.bankCode",
  governmentId: "profile.governmentId",
  taxIdentifier: "profile.taxIdentifier",
  uan: "profile.uan",
  pfNumber: "profile.pfNumber",
  esicNumber: "profile.esicNumber",
  salaryGradeId: "salaryGrade",
};

const DATE_KEYS = new Set(["joinedOn", "dateOfBirth", "identityExpiresOn"]);
const EDITABLE_STATUSES = new Set(["active", "on_leave"]);

export type ProfileSaveContext = {
  pending: boolean;
  isAdmin: boolean;
  joiningDateRequired: boolean;
  maskedFields?: string[];
  revealed: ReadonlySet<string>;
  expectedUpdatedAt?: string | null;
  layout?: readonly CustomFieldLayoutItem[];
};

/**
 * Custom field values for one tab, skipping masked values the viewer has not revealed.
 * `editableOnly` drops fields the employee may not change (self-service saves).
 */
export const customFieldPatch = (
  id: ProfileSectionId,
  form: Record<string, string>,
  ctx: Pick<ProfileSaveContext, "maskedFields" | "revealed" | "layout">,
  editableOnly = false,
) => {
  const customFields: Record<string, string> = {};
  for (const row of customLayoutForTab(id, ctx.layout)) {
    if (editableOnly && !row.employeeEditable) continue;
    const maskedKey = `custom.${row.fieldKey}`;
    if (isMasked(ctx.maskedFields, maskedKey) && !ctx.revealed.has(maskedKey)) continue;
    customFields[row.fieldKey] = form[`custom:${row.fieldKey}`]?.trim() ?? "";
  }
  return Object.keys(customFields).length ? customFields : undefined;
};

/** Profile tab each custom field placement renders in. */
const CUSTOM_PLACEMENT_TAB: Record<CustomFieldSection, ProfileSectionId> = {
  personal_basic: "personal",
  personal_address: "personal",
  personal_permanent: "personal",
  personal_emergency: "personal",
  identity: "identity",
  bank_account: "bank",
  statutory: "bank",
  job: "job",
};

export const customLayoutForTab = (
  id: ProfileSectionId,
  layout: readonly CustomFieldLayoutItem[] | undefined,
) => (layout ?? []).filter((row) => CUSTOM_PLACEMENT_TAB[row.section] === id);

export const isSectionEditable = (id: ProfileSectionId) =>
  id !== "documents" && id !== "payslips" && !HISTORY_SECTION_IDS.has(id);

export const isWorkEmailEditable = (pending: boolean) => pending;

export const customFieldFormKey = (policyKey: string) =>
  `custom:${policyKey.replace(/^custom\./, "")}`;

export const customFieldMaskedKey = (formKey: string) =>
  `custom.${formKey.slice("custom:".length)}`;

export const visibleProfileSections = (input: {
  pending: boolean;
  hasCustomFields?: boolean;
  canViewPayslips?: boolean;
  exited?: boolean;
  movedHere?: boolean;
}) =>
  PROFILE_SECTIONS.filter((section) => {
    if (input.pending) return section.id === "job";
    if (section.id === "claims") return Boolean(input.movedHere);
    if (section.id === "exit") return Boolean(input.exited);
    if (HISTORY_SECTION_IDS.has(section.id)) return Boolean(input.exited || input.movedHere);
    if (section.id === "custom") return Boolean(input.hasCustomFields);
    if (section.id === "payslips") return Boolean(input.canViewPayslips);
    return true;
  });

export const profileNavGroups = (input: {
  pending: boolean;
  hasCustomFields?: boolean;
  canViewPayslips?: boolean;
  exited?: boolean;
  movedHere?: boolean;
}) => {
  const groups: Array<{ label: string; items: Array<{ id: ProfileSectionId; label: string }> }> =
    [];
  for (const section of visibleProfileSections(input)) {
    const group = groups.find((row) => row.label === section.group);
    const item = { id: section.id, label: section.label };
    if (group) group.items.push(item);
    else groups.push({ label: section.group, items: [item] });
  }
  return groups;
};

/**
 * Admin employee profile shows 5 horizontal sections (no Other Documents or Custom fields).
 * An offboarded employee's record adds Other Documents and the History group. Someone who moved
 * here from another entity has History too, so records from before the move can be read.
 */
export const adminEmployeeNavGroups = (pending: boolean, exited = false, movedHere = false) =>
  profileNavGroups({
    pending,
    hasCustomFields: false,
    canViewPayslips: !pending,
    exited,
    movedHere,
  })
    .map((group) => ({
      ...group,
      items: group.items.filter(
        (item) => (exited || item.id !== "documents") && item.id !== "custom",
      ),
    }))
    .filter((group) => group.items.length > 0);

export const sectionFieldLabels = (
  id: ProfileSectionId,
  options: { pending?: boolean; canAssignLegalEntity?: boolean } = {},
) => {
  if (id === "job") {
    const labels = options.pending ? [...PENDING_JOB_FIELDS] : [...JOB_FIELDS];
    return options.canAssignLegalEntity === false
      ? labels.filter((label) => label !== "Legal entity")
      : labels;
  }
  if (id === "personal") return [...PERSONAL_FIELDS];
  if (id === "identity") return [...IDENTITY_FIELDS];
  if (id === "bank") return [...BANK_FIELDS, ...STATUTORY_FIELDS];
  return [];
};

export const sectionFormKeys = (
  id: ProfileSectionId,
  options: {
    pending?: boolean;
    form?: Record<string, string>;
    layout?: readonly CustomFieldLayoutItem[];
  } = {},
) => {
  const custom = options.pending
    ? []
    : customLayoutForTab(id, options.layout).map((row) => `custom:${row.fieldKey}`);
  if (id === "job") return [...(options.pending ? JOB_KEYS_PENDING : JOB_KEYS_EMPLOYED), ...custom];
  if (id === "personal") return [...PERSONAL_KEYS, ...custom];
  if (id === "identity") return [...IDENTITY_KEYS, ...custom];
  if (id === "bank") return [...BANK_KEYS, ...STATUTORY_KEYS, ...custom];
  if (id === "custom") {
    return Object.keys(options.form ?? {}).filter((key) => key.startsWith("custom:"));
  }
  return [];
};

export const toDateOnly = (value: string | null | undefined) => {
  if (value === undefined) return undefined;
  if (value === null || !value.trim()) return null;
  const trimmed = value.trim();
  if (trimmed.includes("*")) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const dmy = /^(\d{2})[-/](\d{2})[-/](\d{4})$/.exec(trimmed);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) return trimmed.slice(0, 10);
  return trimmed;
};

const isMasked = (fields: string[] | undefined, key: string) => Boolean(fields?.includes(key));

const textOrNull = (value: string | undefined) => {
  const next = value?.trim() ?? "";
  return next ? next : null;
};

const sensitiveOrPlain = (
  formKey: string,
  form: Record<string, string>,
  ctx: ProfileSaveContext,
) => {
  const value = form[formKey] ?? "";
  const maskedKey = SENSITIVE_KEYS[formKey];
  if (maskedKey && isMasked(ctx.maskedFields, maskedKey) && !ctx.revealed.has(maskedKey)) {
    return undefined;
  }
  if (value.includes("*")) return undefined;
  if (DATE_KEYS.has(formKey)) return toDateOnly(value);
  return textOrNull(value);
};

/** True when a saved id is no longer among the active options (options loaded only). */
export const isInactiveChoice = (id: string | undefined, active?: Array<{ id: string }>) =>
  Boolean(id && active && !active.some((row) => row.id === id));

export const validateProfileSection = (
  id: ProfileSectionId,
  form: Record<string, string>,
  snapshot: Record<string, string>,
  ctx: Pick<ProfileSaveContext, "pending" | "isAdmin" | "joiningDateRequired"> & {
    maskedFields?: string[];
    revealed?: ReadonlySet<string>;
    countries?: CountryOption[];
  },
) => {
  if (id === "job") {
    if (ctx.pending && !form.firstName?.trim()) return "First name is required.";
    if (!form.employeeNumber?.trim()) return "Employee ID is required.";
    if (ctx.pending && !form.email?.trim()) return "Work email is required.";
    if (ctx.pending && form.email && !form.email.includes("@")) return "Enter a valid work email.";
    if (!ctx.isAdmin && !form.designationId) return "Job title is required.";
    if (!form.departmentId) return "Department is required.";
    if (form.businessUnitId === "__other__" && !form.businessUnitCustom?.trim()) {
      return "Enter a custom business unit name.";
    }
    if (form.businessUnitCustom && form.businessUnitCustom.trim().length > 191) {
      return "Custom business unit name must be 191 characters or fewer.";
    }
    if ((snapshot.businessUnitId || snapshot.businessUnitCustom) && !form.businessUnitId) {
      return "Business unit is required.";
    }
    if (ctx.joiningDateRequired && !form.joinedOn?.trim()) return "Joining date is required.";
    if (!ctx.pending && !form.workType?.trim()) return "Work type is required.";
  }
  if (id === "personal") {
    if (!form.firstName?.trim()) return "First name is required.";
    if (!form.lastName?.trim()) return "Last name is required.";
    const countries = ctx.countries ?? [];
    const phoneHidden =
      Boolean(form.phone?.includes("*")) ||
      (isMasked(ctx.maskedFields, "phone") &&
        !ctx.revealed?.has("phone") &&
        Boolean(form.phone?.trim()));
    if (!phoneHidden) {
      const phoneError = validateMobileNumber(form.phone, countries, form.country);
      if (phoneError) return phoneError;
    }
    const alternateHidden =
      Boolean(form.alternatePhone?.includes("*")) ||
      (isMasked(ctx.maskedFields, "profile.alternatePhone") &&
        !ctx.revealed?.has("profile.alternatePhone") &&
        Boolean(form.alternatePhone?.trim()));
    if (
      !alternateHidden &&
      form.alternatePhone?.trim() &&
      !isDialCodeOnlyPhone(form.alternatePhone)
    ) {
      const alternateError = validateMobileNumber(form.alternatePhone, countries, form.country);
      if (alternateError) return `Alternate phone: ${alternateError}`;
    }
    const emergencyHidden =
      Boolean(form.emergencyContactPhone?.includes("*")) ||
      (isMasked(ctx.maskedFields, "profile.emergencyContactPhone") &&
        !ctx.revealed?.has("profile.emergencyContactPhone") &&
        Boolean(form.emergencyContactPhone?.trim()));
    const hadEmergencyPhone =
      Boolean(snapshot.emergencyContactPhone?.trim()) &&
      !isDialCodeOnlyPhone(snapshot.emergencyContactPhone);
    if (
      !emergencyHidden &&
      ((form.emergencyContactPhone?.trim() && !isDialCodeOnlyPhone(form.emergencyContactPhone)) ||
        hadEmergencyPhone)
    ) {
      const emergencyError = validateMobileNumber(
        form.emergencyContactPhone,
        countries,
        form.country,
      );
      if (emergencyError) return `Emergency contact mobile: ${emergencyError}`;
    }
  }
  if (id === "identity") {
    if (!form.identityDocumentType?.trim()) return "Document type is required.";
    if (!form.identityIssuingCountry?.trim()) return "Issuing country is required.";
  }
  if (id === "bank") {
    if (!form.bankAccountHolderName?.trim()) return "Account holder name is required.";
    if (!form.bankAccountNumber?.trim()) return "Account number is required.";
  }
  return null;
};

export const buildSectionPatch = (
  id: ProfileSectionId,
  form: Record<string, string>,
  ctx: ProfileSaveContext,
) => {
  const body: Record<string, unknown> = {};
  if (ctx.expectedUpdatedAt) body.expectedUpdatedAt = ctx.expectedUpdatedAt;

  if (id === "job") {
    body.employeeNumber = textOrNull(form.employeeNumber);
    body.departmentId = form.departmentId || null;
    body.designationId = form.designationId || null;
    if (form.businessUnitId === "__other__") {
      body.businessUnitId = null;
      body.businessUnitCustom = form.businessUnitCustom?.trim() || null;
    } else if (form.businessUnitId) {
      body.businessUnitId = form.businessUnitId;
      body.businessUnitCustom = null;
    }
    if (ctx.pending) {
      body.firstName = form.firstName?.trim() ?? "";
      body.lastName = form.lastName?.trim() ?? "";
      body.email = form.email?.trim();
      return body;
    }
    const salaryGradeId = sensitiveOrPlain("salaryGradeId", form, ctx);
    if (salaryGradeId !== undefined) body.salaryGradeId = salaryGradeId;
    body.shiftTypeId = form.shiftTypeId || null;
    body.reportsToMembershipId = form.reportsToMembershipId || null;
    body.employmentType = textOrNull(form.employmentType);
    if (EDITABLE_STATUSES.has(form.employmentStatus ?? "")) {
      body.employmentStatus = form.employmentStatus;
    }
    const joinedOn = sensitiveOrPlain("joinedOn", form, ctx);
    if (joinedOn !== undefined) body.joinedOn = joinedOn;
    body.workType = form.workType || null;
    body.primaryWorkLocation = textOrNull(form.primaryWorkLocation);
    body.secondaryWorkLocation = textOrNull(form.secondaryWorkLocation);
    body.workLocation = textOrNull(form.primaryWorkLocation);
    const jobCustom = customFieldPatch(id, form, ctx);
    if (jobCustom) body.customFields = jobCustom;
    return body;
  }

  if (id === "custom") {
    const customFields: Record<string, string> = {};
    for (const [key, value] of Object.entries(form)) {
      if (!key.startsWith("custom:")) continue;
      const fieldKey = key.slice("custom:".length);
      const maskedKey = customFieldMaskedKey(key);
      if (isMasked(ctx.maskedFields, maskedKey) && !ctx.revealed.has(maskedKey)) continue;
      if (value.includes("*")) continue;
      customFields[fieldKey] = value;
    }
    body.customFields = customFields;
    return body;
  }

  const keys =
    id === "personal"
      ? PERSONAL_KEYS
      : id === "identity"
        ? IDENTITY_KEYS
        : id === "bank"
          ? [...BANK_KEYS, ...STATUTORY_KEYS]
          : [];

  for (const key of keys) {
    if (key === "identityDocumentType") {
      body.identityDocumentType = resolveIdentityDocumentTypeValue(
        form.identityDocumentType,
        form.identityDocumentOtherType,
      );
      continue;
    }
    if (key === "identityDocumentOtherType") {
      continue;
    }
    if (key === "identityExpiresOn") {
      const ruleNone = ["aadhaar", "voter_id"].includes(form.identityDocumentType ?? "");
      body.identityExpiresOn = ruleNone ? null : toDateOnly(form.identityExpiresOn);
      continue;
    }
    const value = sensitiveOrPlain(key, form, ctx);
    if (value !== undefined) {
      if (key === "alternatePhone" && typeof value === "string" && isDialCodeOnlyPhone(value)) {
        body[key] = null;
      } else {
        body[key] = value;
      }
    }
  }
  const custom = customFieldPatch(id, form, ctx);
  if (custom) body.customFields = custom;

  return body;
};

const REQUIRED_BANK_DOC_TYPES = new Set(["bank_statutory", "tax_form"]);

const matchesRequiredTitle = (candidate: string | null | undefined, requiredTitle: string) => {
  const normCandidate = (candidate ?? "").trim().toLowerCase();
  const normRequired = requiredTitle.trim().toLowerCase();
  if (!normCandidate || !normRequired) return false;
  return normCandidate === normRequired || normCandidate.startsWith(`${normRequired} `);
};

export const missingRequiredDocuments = (
  documents: ReadonlyArray<{
    title?: string | null;
    documentType?: string | null;
    verificationStatus?: string | null;
  }>,
  requiredTitles: readonly string[],
  stagedTitles: readonly string[] = [],
) =>
  requiredTitles.filter((title) => {
    const uploaded = documents.some(
      (doc) =>
        doc.verificationStatus?.trim().toLowerCase() !== "rejected" &&
        (!doc.documentType || REQUIRED_BANK_DOC_TYPES.has(doc.documentType)) &&
        matchesRequiredTitle(doc.title, title),
    );
    const staged = stagedTitles.some((stagedTitle) => matchesRequiredTitle(stagedTitle, title));
    return !uploaded && !staged;
  });

export const formatMissingRequiredDocumentsError = (missing: readonly string[]) => {
  if (missing.length === 0) return null;
  if (missing.length === 1) {
    return `Upload ${missing[0]} in Related Documents before saving.`;
  }
  return `Upload ${missing.slice(0, -1).join(", ")} and ${missing[missing.length - 1]} in Related Documents before saving.`;
};

export type NamedUploadQueueItem<T = File> =
  | { kind: "quick"; slotTitle: string; title: string; file: T }
  | { kind: "other"; title: string; file: T };

/**
 * Runs a document upload queue sequentially and invokes `onItemUploaded` as soon as
 * each individual upload completes so retries after a partial failure never re-post
 * files that already succeeded.
 */
export const runDocumentUploadQueue = async <T>(
  queue: ReadonlyArray<NamedUploadQueueItem<T>>,
  uploadItem: (item: NamedUploadQueueItem<T>) => Promise<void>,
  onItemUploaded: (item: NamedUploadQueueItem<T>) => void,
): Promise<{ uploadedCount: number; error: unknown | null }> => {
  let uploadedCount = 0;
  for (const item of queue) {
    try {
      await uploadItem(item);
      uploadedCount += 1;
      onItemUploaded(item);
    } catch (error) {
      return { uploadedCount, error };
    }
  }
  return { uploadedCount, error: null };
};

export type PendingApprovalBadge = {
  key: string;
  label: string;
  description: string;
};

export type ProfileChangeStatusTone = "progress" | "active" | "rejected";

export type ProfileChangeStatusBadge = {
  id: string;
  key: string;
  section: string;
  status: "pending" | "approved" | "rejected";
  tone: ProfileChangeStatusTone;
  label: string;
  description: string;
  decisionReason: string | null;
};

const PROFILE_CHANGE_STATUS_META: Record<
  "pending" | "approved" | "rejected",
  { label: string; tone: ProfileChangeStatusTone }
> = {
  pending: { label: "Awaiting Admin Approval", tone: "progress" },
  approved: { label: "Changes Approved", tone: "active" },
  rejected: { label: "Changes Rejected", tone: "rejected" },
};

const SECTION_PENDING_BADGE_MAP: Record<
  string,
  { tabSection: "personal" | "identity" | "bank"; label: string }
> = {
  personal: { tabSection: "personal", label: "Awaiting Admin Approval" },
  identity: { tabSection: "identity", label: "Awaiting Admin Approval" },
  bank: { tabSection: "bank", label: "Awaiting Admin Approval" },
  statutory: { tabSection: "bank", label: "Awaiting Admin Approval" },
};

/**
 * Returns section-scoped pending-approval pills shown beside the Edit button for
 * the active section header so users can see which pending update applies there.
 */
export const pendingApprovalPillsForSection = (
  pendingChanges: ReadonlyArray<{ id?: string; section?: string | null }> | null | undefined,
  activeSection: string,
): PendingApprovalBadge[] => {
  if (!pendingChanges?.length) return [];
  const seenSections = new Set<string>();
  const badges: PendingApprovalBadge[] = [];
  for (const item of pendingChanges) {
    const section = item.section?.trim();
    if (!section || seenSections.has(section)) continue;
    const mapped = SECTION_PENDING_BADGE_MAP[section];
    if (!mapped || mapped.tabSection !== activeSection) continue;
    seenSections.add(section);
    badges.push({
      key: item.id ? `${section}:${item.id}` : section,
      label: mapped.label,
      description: `Your ${section} update is awaiting admin approval.`,
    });
  }
  return badges;
};

/**
 * Builds consistent section header status badges (`Awaiting Admin Approval`,
 * `Changes Approved`, `Changes Rejected`) for Job, Personal, Identity, and Bank sections.
 */
export const profileChangeStatusPillsForSection = (
  statuses: ReadonlyArray<ProfileSectionChangeStatus> | null | undefined,
  activeSection: string,
): ProfileChangeStatusBadge[] => {
  if (!statuses?.length) return [];
  const badges: ProfileChangeStatusBadge[] = [];
  const seenStatuses = new Set<ProfileSectionChangeStatus["status"]>();
  for (const matched of statuses) {
    if (matched.tabSection !== activeSection) continue;
    if ((matched.status === "approved" || matched.status === "rejected") && matched.acknowledged) {
      continue;
    }
    if (seenStatuses.has(matched.status)) continue;
    seenStatuses.add(matched.status);
    const meta = PROFILE_CHANGE_STATUS_META[matched.status];
    const baseDescription =
      matched.status === "pending"
        ? "These updated fields are awaiting admin approval."
        : matched.status === "approved"
          ? "Your submitted profile changes have been approved."
          : matched.decisionReason
            ? `Your submitted changes were rejected: ${matched.decisionReason}`
            : "Your submitted changes were rejected and previously approved values have been restored.";
    badges.push({
      id: matched.id,
      key: `${matched.tabSection}:${matched.status}:${matched.id}`,
      section: matched.section,
      status: matched.status,
      tone: meta.tone,
      label: meta.label,
      description: baseDescription,
      decisionReason: matched.decisionReason,
    });
  }
  return badges;
};

/**
 * Returns `"pending"`, `"approved"`, or `"rejected"` when a specific form field was modified
 * in an active pending submission or an unacknowledged decided submission for the active section.
 */
export const fieldChangeHighlightStatus = (
  statuses: ReadonlyArray<ProfileSectionChangeStatus> | null | undefined,
  activeSection: string,
  formKey: string,
  form?: Record<string, string>,
): "pending" | "approved" | "rejected" | null => {
  if (!statuses?.length) return null;
  let result: "pending" | "approved" | "rejected" | null = null;
  for (const matched of statuses) {
    if (matched.tabSection !== activeSection) continue;
    if ((matched.status === "approved" || matched.status === "rejected") && matched.acknowledged) {
      continue;
    }
    const fields = new Set(matched.modifiedFields);
    const directMatch = fields.has(formKey);
    const mappedMatch =
      (formKey === "identityDocumentOtherType" &&
        form?.identityDocumentType === "other" &&
        fields.has("identityDocumentType")) ||
      // Custom fields are keyed `custom:<key>` in the form and `custom.<key>` in change requests.
      (formKey.startsWith("custom:") && fields.has(`custom.${formKey.slice("custom:".length)}`)) ||
      (formKey === "primaryWorkLocation" && fields.has("workLocation")) ||
      (formKey === "workLocation" && fields.has("primaryWorkLocation"));
    if (!directMatch && !mappedMatch) continue;
    if (matched.status === "rejected") return "rejected";
    result = result ?? matched.status;
  }
  return result;
};

export type DocumentHighlightStatus = "staged" | "pending" | "approved" | "rejected" | null;

/**
 * Filters section status badges for header rendering: hides all status pills while
 * editing so pills only appear in view mode after changes are saved.
 */
export const filterVisibleProfileBadges = <
  T extends { status?: string | null; tone?: ProfileChangeStatusTone },
>(
  badges: ReadonlyArray<T> | null | undefined,
  editing: boolean,
): T[] => (editing ? [] : [...(badges ?? [])]);

/** Maps a field or document highlight status to its shared profile CSS class. */
export const profileChangeStatusClass = (status: DocumentHighlightStatus): string =>
  status === "pending"
    ? "is-change-pending"
    : status === "approved"
      ? "is-change-approved"
      : status === "rejected"
        ? "is-change-rejected"
        : status === "staged"
          ? "is-change-staged"
          : "";

const normalizeDocumentHighlight = (
  raw: string | null | undefined,
  options?: { includeRejected?: boolean },
): "pending" | "rejected" | null => {
  const status = raw?.trim().toLowerCase();
  if (status === "pending") return "pending";
  if (options?.includeRejected !== false && status === "rejected") return "rejected";
  return null;
};

/** Returns document IDs newly approved on first view (`!acknowledged`) for the active tab. */
export const approvedDocumentIdsForSection = (
  statuses: ReadonlyArray<ProfileSectionChangeStatus> | null | undefined,
  activeSection: string,
): Set<string> => {
  if (!statuses?.length) return new Set();
  const ids = new Set<string>();
  for (const matched of statuses) {
    if (
      matched.tabSection !== activeSection ||
      matched.status !== "approved" ||
      matched.acknowledged
    ) {
      continue;
    }
    for (const field of matched.modifiedFields) ids.add(field);
  }
  return ids;
};

/** Returns `"pending"`, `"approved"`, or `"rejected"` when an uploaded document row requires highlight. */
export const documentRowHighlightStatus = (
  row: {
    id?: string;
    verificationStatus?: string | null;
    file?: { id?: string; verificationStatus?: string | null } | null;
  },
  options?: { includeRejected?: boolean; approvedIds?: ReadonlySet<string> },
): "pending" | "approved" | "rejected" | null => {
  const status = normalizeDocumentHighlight(
    row.verificationStatus ?? row.file?.verificationStatus,
    options,
  );
  if (status) return status;
  if (
    options?.approvedIds &&
    ((row.id && options.approvedIds.has(row.id)) ||
      (row.file?.id && options.approvedIds.has(row.file.id)))
  ) {
    return "approved";
  }
  return null;
};

/** Filters profile change statuses to items actively awaiting admin approval. */
export const pendingOnlyProfileStatuses = <T extends { status?: string | null }>(
  statuses: ReadonlyArray<T> | null | undefined,
): T[] => (statuses ?? []).filter((entry) => entry.status?.trim().toLowerCase() === "pending");

/** Quick-upload slots do not receive field approval highlights. */
export const quickSlotHighlightStatus = (_input: {
  slotTitle: string;
  documents: ReadonlyArray<{
    title?: string | null;
    documentType?: string | null;
    verificationStatus?: string | null;
  }>;
  stagedFile?: unknown;
  editing?: boolean;
}): DocumentHighlightStatus => null;

/** Identity upload containers do not receive field approval highlights. */
export const identityUploadHighlightStatus = (_input: {
  rows: ReadonlyArray<{
    verificationStatus?: string | null;
    file?: { verificationStatus?: string | null } | null;
  }>;
  stagedFile?: unknown;
  editing?: boolean;
}): DocumentHighlightStatus => null;

const hasPendingDocumentsForSection = (
  activeSection: string,
  input: {
    documents?: ReadonlyArray<{
      documentType?: string | null;
      verificationStatus?: string | null;
    }> | null;
    identityDocuments?: ReadonlyArray<{
      verificationStatus?: string | null;
      file?: { verificationStatus?: string | null } | null;
    }> | null;
    identityVerificationStatus?: string | null;
  },
) =>
  activeSection === "bank"
    ? Boolean(
        input.documents?.some(
          (doc) =>
            (!doc.documentType || REQUIRED_BANK_DOC_TYPES.has(doc.documentType)) &&
            normalizeDocumentHighlight(doc.verificationStatus) === "pending",
        ),
      )
    : activeSection === "identity"
      ? Boolean(
          input.identityDocuments?.some(
            (row) =>
              normalizeDocumentHighlight(row.verificationStatus ?? row.file?.verificationStatus) ===
              "pending",
          ) || normalizeDocumentHighlight(input.identityVerificationStatus) === "pending",
        )
      : false;

/**
 * Ensures the section header shows `"Awaiting Admin Approval"` whenever an upload
 * in Bank & Statutory or Identity Details is pending verification, even if no
 * text fields were changed alongside the document upload.
 */
export const mergePendingDocumentBadges = (
  statuses: ReadonlyArray<ProfileSectionChangeStatus> | null | undefined,
  activeSection: string,
  input: {
    documents?: ReadonlyArray<{
      documentType?: string | null;
      verificationStatus?: string | null;
    }> | null;
    identityDocuments?: ReadonlyArray<{
      verificationStatus?: string | null;
      file?: { verificationStatus?: string | null } | null;
    }> | null;
    identityVerificationStatus?: string | null;
    fallbackPendingChanges?: ReadonlyArray<{ id?: string; section?: string | null }> | null;
  },
): Array<ProfileChangeStatusBadge | PendingApprovalBadge> => {
  const existing = statuses?.length
    ? profileChangeStatusPillsForSection(statuses, activeSection)
    : pendingApprovalPillsForSection(input.fallbackPendingChanges, activeSection);
  const hasPendingDoc = hasPendingDocumentsForSection(activeSection, input);

  if (
    !hasPendingDoc ||
    existing.some(
      (badge) =>
        ("status" in badge && badge.status === "pending") ||
        badge.label === PROFILE_CHANGE_STATUS_META.pending.label,
    )
  ) {
    return existing;
  }

  return [
    {
      id: `doc-pending-${activeSection}`,
      key: `${activeSection}:pending:documents`,
      section: activeSection,
      status: "pending",
      tone: "progress",
      label: PROFILE_CHANGE_STATUS_META.pending.label,
      description: "Uploaded documents are awaiting admin approval.",
      decisionReason: null,
    },
    ...existing,
  ];
};

/**
 * Status pills for the Related Documents container only: shows pending/approved/rejected
 * pills strictly for uploaded or edited documents, ignoring field-only bank/profile edits.
 */
export const documentSectionStatusBadges = (
  statuses: ReadonlyArray<ProfileSectionChangeStatus> | null | undefined,
  activeSection: string,
  input: {
    documents?: ReadonlyArray<{
      documentType?: string | null;
      verificationStatus?: string | null;
    }> | null;
    identityDocuments?: ReadonlyArray<{
      verificationStatus?: string | null;
      file?: { verificationStatus?: string | null } | null;
    }> | null;
    identityVerificationStatus?: string | null;
  },
): Array<ProfileChangeStatusBadge | PendingApprovalBadge> => {
  const docOnlyStatuses = (statuses ?? []).filter((entry) => entry.section === "documents");
  return mergePendingDocumentBadges(docOnlyStatuses, activeSection, input);
};
