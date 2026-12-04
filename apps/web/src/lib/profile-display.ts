import { formatDmy } from "./dates";

export const EMPTY_VALUE = "Not provided";

export const EMPLOYMENT_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  on_leave: "On leave",
  exited: "Exited",
};

export const GENDER_LABELS: Record<string, string> = {
  female: "Female",
  male: "Male",
  other: "Other",
  non_binary: "Non-binary",
  unspecified: "Prefer not to say",
};

export const FIGMA_GENDER_OPTIONS = [
  { value: "female", label: "Female" },
  { value: "male", label: "Male" },
  { value: "other", label: "Other" },
] as const;

const LEGACY_GENDER_VALUES = ["non_binary", "unspecified"] as const;

export const FIGMA_MARITAL_OPTIONS = [
  { value: "single", label: "Single" },
  { value: "married", label: "Married" },
] as const;

export const MARITAL_STATUS_LABELS: Record<string, string> = {
  single: "Single",
  married: "Married",
  other: "Other",
};

const withStoredOptions = (
  baseOptions: ReadonlyArray<{ value: string; label: string }>,
  labels: Record<string, string>,
  currentValue?: string | null,
  persistedValue?: string | null,
  includeBlank = false,
  preservedValues: ReadonlyArray<string> = [],
): Array<{ value: string; label: string }> => {
  const options: Array<{ value: string; label: string }> = includeBlank
    ? [{ value: "", label: "Select" }, ...baseOptions]
    : [...baseOptions];

  const candidateValues = new Set(
    [persistedValue, currentValue].map((value) => (value ?? "").trim()).filter(Boolean),
  );

  for (const preserved of preservedValues) {
    if (candidateValues.has(preserved) && !options.some((opt) => opt.value === preserved)) {
      options.push({ value: preserved, label: labels[preserved] ?? preserved });
    }
  }

  for (const value of candidateValues) {
    if (!options.some((opt) => opt.value === value)) {
      options.push({ value, label: labels[value] ?? value });
    }
  }

  return options;
};

/**
 * Returns the Figma gender options for new selections while preserving any
 * legacy value (`non_binary`, `unspecified`, etc.) already stored on the profile
 * so viewing or editing that record never drops or misrepresents it.
 */
export const genderOptionsFor = (
  currentValue?: string | null,
  persistedValue?: string | null,
  includeBlank = false,
): Array<{ value: string; label: string }> =>
  withStoredOptions(
    FIGMA_GENDER_OPTIONS,
    GENDER_LABELS,
    currentValue,
    persistedValue,
    includeBlank,
    LEGACY_GENDER_VALUES,
  );

/**
 * Returns the Figma marital status options while preserving any stored legacy
 * value (such as `other`) so read-only display and editing remain intact.
 */
export const maritalOptionsFor = (
  currentValue?: string | null,
  persistedValue?: string | null,
): Array<{ value: string; label: string }> =>
  withStoredOptions(FIGMA_MARITAL_OPTIONS, MARITAL_STATUS_LABELS, currentValue, persistedValue);

export const IDENTITY_DOCUMENT_OPTIONS = [
  { value: "", label: "Select document type" },
  { value: "passport", label: "Passport" },
  { value: "national_id", label: "National ID" },
  { value: "driving_license", label: "Driving licence" },
  { value: "voter_id", label: "Voter ID" },
  { value: "other", label: "Other" },
];

const STANDARD_IDENTITY_DOCUMENT_TYPES = new Set([
  "passport",
  "national_id",
  "driving_license",
  "voter_id",
]);

const LEGACY_IDENTITY_DOCUMENT_LABELS: Record<string, string> = {
  aadhaar: "Aadhaar",
};

/** Splits stored identityDocumentType into dropdown value ("other" for custom types) + custom text. */
export const splitIdentityDocumentType = (
  value: string | null | undefined,
): { identityDocumentType: string; identityDocumentOtherType: string } => {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return { identityDocumentType: "", identityDocumentOtherType: "" };
  if (STANDARD_IDENTITY_DOCUMENT_TYPES.has(trimmed)) {
    return { identityDocumentType: trimmed, identityDocumentOtherType: "" };
  }
  if (trimmed.toLowerCase() === "other") {
    return { identityDocumentType: "other", identityDocumentOtherType: "" };
  }
  return {
    identityDocumentType: "other",
    identityDocumentOtherType: LEGACY_IDENTITY_DOCUMENT_LABELS[trimmed] ?? trimmed,
  };
};

/** Resolves selected identityDocumentType + optional Document name into the stored value. */
export const resolveIdentityDocumentTypeValue = (
  selectedType: string | null | undefined,
  otherType: string | null | undefined,
): string | null => {
  const selected = selectedType?.trim() ?? "";
  if (!selected) return null;
  if (selected === "other") {
    const custom = otherType?.trim() ?? "";
    return custom || "other";
  }
  return selected;
};

export const identityDocumentTypeLabel = (value: string | null | undefined): string => {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return EMPTY_VALUE;
  const match = IDENTITY_DOCUMENT_OPTIONS.find((opt) => opt.value === trimmed);
  return match ? match.label : (LEGACY_IDENTITY_DOCUMENT_LABELS[trimmed] ?? trimmed);
};

/** Whether identity expiry applies for a document type. */
export const identityExpiryRule = (
  documentType: string | null | undefined,
): "none" | "required" | "optional" => {
  switch ((documentType || "").trim()) {
    case "aadhaar":
    case "voter_id":
      return "none";
    case "driving_license":
    case "passport":
      return "required";
    case "national_id":
    case "other":
      return "optional";
    default:
      return "optional";
  }
};

export const BANK_ACCOUNT_TYPE_OPTIONS = [
  { value: "savings", label: "Savings" },
  { value: "current", label: "Current" },
  { value: "salary", label: "Salary" },
  { value: "other", label: "Other" },
];

export const VERIFICATION_STATUS_OPTIONS = [
  { value: "unverified", label: "Unverified" },
  { value: "pending", label: "Pending" },
  { value: "verified", label: "Verified" },
];

export const displayValue = (value: string | null | undefined) => {
  const next = value?.trim();
  return next ? next : EMPTY_VALUE;
};

export const displayLabel = (value: string | null | undefined, labels: Record<string, string>) => {
  const next = value?.trim();
  if (!next) {
    return EMPTY_VALUE;
  }
  return labels[next] || next.replaceAll("_", " ");
};

export const displayDate = (value: string | null | undefined) => {
  const next = value?.trim();
  if (!next || next.includes("*")) {
    return next?.includes("*") ? next : EMPTY_VALUE;
  }
  const date = /^\d{4}-\d{2}-\d{2}/.test(next) ? next.slice(0, 10) : next;
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) {
    return next;
  }
  return formatDmy(date);
};

export const fullName = (firstName?: string | null, lastName?: string | null) =>
  [firstName, lastName].filter(Boolean).join(" ").trim();
