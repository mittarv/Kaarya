import type { CustomFieldLayoutItem, CustomFieldSection } from "./types";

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
] as const;

export type ProfileSectionId = (typeof PROFILE_SECTION_IDS)[number];

export type ProfileSection = {
  id: ProfileSectionId;
  label: string;
  group: "Information" | "Additional";
};

export const PROFILE_SECTIONS: readonly ProfileSection[] = [
  { id: "job", label: "Job Details", group: "Information" },
  { id: "personal", label: "Personal Details", group: "Information" },
  { id: "identity", label: "Identity Details", group: "Information" },
  { id: "bank", label: "Bank and social security details", group: "Additional" },
  { id: "documents", label: "Other Documents", group: "Additional" },
  { id: "payslips", label: "Payslips", group: "Additional" },
  { id: "custom", label: "Custom fields", group: "Additional" },
];

const JOB_FIELDS = [
  "Employee ID",
  "Work email",
  "Job title",
  "Department",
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

export const isSectionEditable = (id: ProfileSectionId) => id !== "documents" && id !== "payslips";

export const isWorkEmailEditable = (pending: boolean) => pending;

export const customFieldFormKey = (policyKey: string) =>
  `custom:${policyKey.replace(/^custom\./, "")}`;

export const customFieldMaskedKey = (formKey: string) =>
  `custom.${formKey.slice("custom:".length)}`;

export const visibleProfileSections = (input: {
  pending: boolean;
  hasCustomFields?: boolean;
  canViewPayslips?: boolean;
}) =>
  PROFILE_SECTIONS.filter((section) => {
    if (input.pending) return section.id === "job";
    if (section.id === "custom") return Boolean(input.hasCustomFields);
    if (section.id === "payslips") return Boolean(input.canViewPayslips);
    return true;
  });

export const profileNavGroups = (input: {
  pending: boolean;
  hasCustomFields?: boolean;
  canViewPayslips?: boolean;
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

/** Admin employee profile shows 5 horizontal sections (no Other Documents or Custom fields). */
export const adminEmployeeNavGroups = (pending: boolean) =>
  profileNavGroups({
    pending,
    hasCustomFields: false,
    canViewPayslips: !pending,
  })
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.id !== "documents" && item.id !== "custom"),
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

export const validateProfileSection = (
  id: ProfileSectionId,
  form: Record<string, string>,
  snapshot: Record<string, string>,
  ctx: Pick<ProfileSaveContext, "pending" | "isAdmin" | "joiningDateRequired">,
) => {
  if (id === "job") {
    if (ctx.pending && !form.firstName?.trim()) return "First name is required.";
    if (!form.employeeNumber?.trim()) return "Employee ID is required.";
    if (ctx.pending && !form.email?.trim()) return "Work email is required.";
    if (ctx.pending && form.email && !form.email.includes("@")) return "Enter a valid work email.";
    if (ctx.pending && !ctx.isAdmin && !form.designationId) return "Job title is required.";
    if (ctx.pending && !form.departmentId) return "Department is required.";
    if (ctx.joiningDateRequired && !form.joinedOn?.trim()) return "Joining date is required.";
  }
  if (id === "personal") {
    if (!form.firstName?.trim()) return "First name is required.";
  }
  if (id === "identity") {
    if (!form.identityDocumentType?.trim()) return "Document type is required.";
    if (!form.governmentId?.trim()) return "Document number is required.";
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
    if (key === "identityExpiresOn") {
      const ruleNone = ["aadhaar", "voter_id"].includes(form.identityDocumentType ?? "");
      body.identityExpiresOn = ruleNone ? null : toDateOnly(form.identityExpiresOn);
      continue;
    }
    const value = sensitiveOrPlain(key, form, ctx);
    if (value !== undefined) body[key] = value;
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
  documents: ReadonlyArray<{ title?: string | null; documentType?: string | null }>,
  requiredTitles: readonly string[],
  stagedTitles: readonly string[] = [],
) =>
  requiredTitles.filter((title) => {
    const uploaded = documents.some(
      (doc) =>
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

const SECTION_PENDING_BADGE_MAP: Record<
  string,
  { tabSection: "personal" | "identity" | "bank"; label: string }
> = {
  personal: { tabSection: "personal", label: "Personal update pending" },
  identity: { tabSection: "identity", label: "Identity update pending" },
  bank: { tabSection: "bank", label: "Bank update pending" },
  statutory: { tabSection: "bank", label: "Statutory update pending" },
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
      description: `Your ${section} update is pending admin approval. Current saved values stay unchanged until approved.`,
    });
  }
  return badges;
};
