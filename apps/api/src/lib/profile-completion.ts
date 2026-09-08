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
