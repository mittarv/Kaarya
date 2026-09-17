export const EMPTY_VALUE = "Not provided";

export const EMPLOYMENT_STATUS_LABELS: Record<string, string> = {
  active: "Active",
  on_leave: "On leave",
  exited: "Exited",
};

export const GENDER_LABELS: Record<string, string> = {
  female: "Female",
  male: "Male",
  non_binary: "Non-binary",
  unspecified: "Prefer not to say",
};

export const IDENTITY_DOCUMENT_OPTIONS = [
  { value: "", label: "Select document type" },
  { value: "aadhaar", label: "Aadhaar" },
  { value: "passport", label: "Passport" },
  { value: "national_id", label: "National ID" },
  { value: "driving_license", label: "Driving licence" },
  { value: "voter_id", label: "Voter ID" },
  { value: "other", label: "Other" },
];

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
  { value: "", label: "Select" },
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
  return parsed.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
};

export const fullName = (firstName?: string | null, lastName?: string | null) =>
  [firstName, lastName].filter(Boolean).join(" ").trim();
