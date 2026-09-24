export const SCHEME_TYPES = [
  "contribution",
  "threshold_contribution",
  "withholding_tax",
  "filing_only",
] as const;

export type SchemeType = (typeof SCHEME_TYPES)[number];

export const FILING_FREQUENCIES = ["monthly", "quarterly", "annual"] as const;
export type FilingFrequency = (typeof FILING_FREQUENCIES)[number];

export const FILING_STATUSES = ["pending", "filed", "overdue", "revised"] as const;
export type FilingStatus = (typeof FILING_STATUSES)[number];

export const LEGAL_ENTITY_MESSAGES = {
  notFound: "Legal entity not found.",
  nameTaken: "A legal entity with that name already exists.",
  countryRequired: "Country is required.",
  hasSchemes: "Deactivate or remove statutory schemes before deactivating this legal entity.",
  hasOpenAssignments: "Close employee assignments before deactivating this legal entity.",
} as const;

export const SCHEME_MESSAGES = {
  notFound: "Statutory scheme not found.",
  nameTaken: "A scheme with that name already exists on this legal entity.",
  invalidType:
    "Scheme type must be contribution, threshold_contribution, withholding_tax, or filing_only.",
  versionExists: "That version label is already used.",
  versionOverlap: "Effective dates overlap an existing version.",
  versionRequired: "Add a scheme version with rates before activating payroll calculations.",
} as const;

export const FILING_MESSAGES = {
  requirementNotFound: "Filing requirement not found.",
  recordNotFound: "Filing record not found.",
  alreadyFiled: "This filing is already marked as filed.",
  invalidFrequency: "Frequency must be monthly, quarterly, or annual.",
  invalidDueDay: "Due day must be 1–28 or last.",
} as const;

export const nameKeyFor = (name: string) => name.trim().toLowerCase();

export const isSchemeType = (value: string): value is SchemeType =>
  (SCHEME_TYPES as readonly string[]).includes(value);

export const isFilingFrequency = (value: string): value is FilingFrequency =>
  (FILING_FREQUENCIES as readonly string[]).includes(value);

