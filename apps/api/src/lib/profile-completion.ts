export const EMPLOYEE_PROFILE_REQUIRED = [
  "phone",
  "dateOfBirth",
  "gender",
  "addressLine1",
  "city",
  "country",
  "emergencyContactName",
  "emergencyContactPhone",
] as const;

export type EmployeeProfileFieldKey = (typeof EMPLOYEE_PROFILE_REQUIRED)[number];

export const EMPLOYEE_PROFILE_FIELD_LABELS: Record<EmployeeProfileFieldKey, string> = {
  phone: "Phone",
  dateOfBirth: "Date of birth",
  gender: "Gender",
  addressLine1: "Address",
  city: "City",
  country: "Country",
  emergencyContactName: "Contact person",
  emergencyContactPhone: "Contact person's mobile",
};

export type EmployeeProfileFields = {
  phone?: string | null;
  dateOfBirth?: string | Date | null;
  gender?: string | null;
  addressLine1?: string | null;
  city?: string | null;
  country?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
};

const filled = (value: string | Date | null | undefined) => {
  if (value instanceof Date) return !Number.isNaN(value.getTime());
  return typeof value === "string" && value.trim().length > 0;
};

export const missingEmployeeProfileFields = (input: EmployeeProfileFields) =>
  EMPLOYEE_PROFILE_REQUIRED.filter((key) => !filled(input[key]));

export const missingEmployeeProfileFieldLabels = (input: EmployeeProfileFields) =>
  missingEmployeeProfileFields(input).map((key) => EMPLOYEE_PROFILE_FIELD_LABELS[key]);

export const isEmployeeProfileComplete = (input: EmployeeProfileFields) =>
  missingEmployeeProfileFields(input).length === 0;

export const isEmployeeSelfProfileComplete = (
  input: EmployeeProfileFields & {
    taxIdentifier?: string | null;
    identityDocumentType?: string | null;
    governmentId?: string | null;
    identityDocumentCount: number;
  },
) =>
  isEmployeeProfileComplete(input) &&
  Boolean(input.taxIdentifier?.trim()) &&
  (input.identityDocumentCount > 0 ||
    Boolean(input.identityDocumentType?.trim() && input.governmentId?.trim()));

export const PROFILE_COMPLETION_SELECT = {
  dateOfBirth: true,
  gender: true,
  addressLine1: true,
  city: true,
  country: true,
  emergencyContactName: true,
  emergencyContactPhone: true,
  identityDocumentType: true,
  identityIssuingCountry: true,
  identityVerificationStatus: true,
  bankAccountHolderName: true,
  bankName: true,
  bankAccountType: true,
  bankVerificationStatus: true,
  bankAccountNumber: true,
  governmentId: true,
  taxIdentifier: true,
} as const;

const hasCompletionValue = (value: unknown) =>
  value instanceof Date ? !Number.isNaN(value.getTime()) : Boolean(String(value ?? "").trim());

export const calculateProfileCompletionPercent = (record: {
  user?: { phone?: string | null } | null;
  profile?: Record<string, unknown> | null;
  documentsCount?: number;
  documents?: unknown[] | null;
}) => {
  const profile = record.profile ?? {};
  const hasDocuments =
    typeof record.documentsCount === "number"
      ? record.documentsCount > 0
      : Boolean(record.documents?.length);

  const sections = [
    [
      record.user?.phone,
      profile.dateOfBirth,
      profile.gender,
      profile.addressLine1,
      profile.city,
      profile.country,
      profile.emergencyContactName,
      profile.emergencyContactPhone,
    ],
    [
      profile.identityDocumentType,
      profile.identityIssuingCountry,
      profile.identityVerificationStatus,
    ],
    [
      profile.bankAccountHolderName,
      profile.bankName,
      profile.bankAccountType,
      profile.bankVerificationStatus,
      profile.bankAccountNumber,
    ],
    [profile.governmentId, profile.taxIdentifier],
    [hasDocuments ? "uploaded" : undefined],
  ];
  return Math.round(
    (sections.filter((section) => section.every(hasCompletionValue)).length / sections.length) *
      100,
  );
};
