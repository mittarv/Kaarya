export const EMPLOYEE_PROFILE_REQUIRED = [
  "phone",
  "dateOfBirth",
  "emergencyContactName",
  "emergencyContactPhone",
] as const;

export type EmployeeProfileFieldKey = (typeof EMPLOYEE_PROFILE_REQUIRED)[number];

export const EMPLOYEE_PROFILE_FIELD_LABELS: Record<EmployeeProfileFieldKey, string> = {
  phone: "Phone",
  dateOfBirth: "Date of birth",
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

const hasIdentityType = (type: unknown) => Boolean(String(type ?? "").trim());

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
  (input.identityDocumentCount > 0 || hasIdentityType(input.identityDocumentType));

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

const firstCompletionValue = (...values: unknown[]) => values.find(hasCompletionValue);

export const calculateProfileCompletionPercent = (record: {
  employeeNumber?: string | null;
  departmentId?: string | null;
  department?: { name?: string | null } | null;
  designationId?: string | null;
  designation?: { name?: string | null } | null;
  roleName?: string | null;
  employmentType?: string | null;
  user?: { phone?: string | null } | null;
  profile?: Record<string, unknown> | null;
  documentsCount?: number;
  documents?: unknown[] | null;
}) => {
  const profile = record.profile ?? {};
  const meaningfulType =
    record.employmentType &&
    !["user", "employee"].includes(record.employmentType.trim().toLowerCase())
      ? record.employmentType
      : undefined;

  const sections = [
    [
      record.employeeNumber,
      firstCompletionValue(record.departmentId, record.department?.name),
      firstCompletionValue(record.designationId, record.designation?.name, record.roleName),
      meaningfulType,
    ],
    [
      firstCompletionValue(record.user?.phone, profile.phone),
      profile.dateOfBirth,
      profile.emergencyContactName,
      profile.emergencyContactPhone,
    ],
    [hasIdentityType(profile.identityDocumentType) ? "ok" : "", profile.identityIssuingCountry],
    [profile.bankAccountHolderName, profile.bankAccountNumber],
  ];
  return Math.round(
    (sections.filter((section) => section.every(hasCompletionValue)).length / sections.length) *
      100,
  );
};
