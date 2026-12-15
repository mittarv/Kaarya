export type EmployeeProfileCompletionRecord = {
  pending?: boolean;
  phone?: string | null;
  employeeNumber?: string | null;
  departmentId?: string | null;
  department?: { name?: string | null } | null;
  designationId?: string | null;
  designation?: { name?: string | null } | null;
  roleName?: string | null;
  employmentType?: string | null;
  profile?: {
    dateOfBirth?: string | null;
    gender?: string | null;
    nationality?: string | null;
    addressLine1?: string | null;
    city?: string | null;
    country?: string | null;
    emergencyContactName?: string | null;
    emergencyContactPhone?: string | null;
    identityDocumentType?: string | null;
    identityIssuingCountry?: string | null;
    identityVerificationStatus?: string | null;
    bankAccountHolderName?: string | null;
    bankName?: string | null;
    bankAccountType?: string | null;
    bankVerificationStatus?: string | null;
    bankAccountNumber?: string | null;
    governmentId?: string | null;
    taxIdentifier?: string | null;
    phone?: string | null;
  };
  documents?: Array<{ id?: string | null } | null> | null;
  tools?: unknown[];
};

const hasValue = (value: string | null | undefined) =>
  typeof value === "string" ? value.trim().length > 0 : Boolean(value);

const firstFilled = (...values: Array<string | null | undefined>) => values.find(hasValue);

const sectionProgress = (...values: Array<string | null | undefined>) => {
  const filled = values.filter(hasValue).length;
  const total = values.length;
  return {
    filled,
    total,
    complete: total > 0 && filled === total,
    ratio: total ? filled / total : 0,
  };
};

export const employeeCompletionSections = (person: EmployeeProfileCompletionRecord) => {
  const meaningfulType =
    person.employmentType &&
    !["user", "employee"].includes(person.employmentType.trim().toLowerCase())
      ? person.employmentType
      : undefined;

  const job = sectionProgress(
    person.employeeNumber,
    firstFilled(person.departmentId, person.department?.name),
    firstFilled(person.designationId, person.designation?.name, person.roleName),
    meaningfulType,
  );

  const personal = sectionProgress(
    firstFilled(person.phone, person.profile?.phone),
    person.profile?.dateOfBirth,
    person.profile?.emergencyContactName,
    person.profile?.emergencyContactPhone,
  );

  const identity = sectionProgress(
    person.profile?.identityDocumentType,
    person.profile?.identityIssuingCountry,
  );

  const bank = sectionProgress(
    person.profile?.bankAccountHolderName,
    person.profile?.bankAccountNumber,
  );

  return [
    { label: "Job Details", ...job },
    { label: "Personal Details", ...personal },
    { label: "Identity Details", ...identity },
    { label: "Bank & Statutory", ...bank },
  ] as const;
};

export type ProfileCompletionSectionItem = {
  label: string;
  complete: boolean;
};

export type ProfileCompletionSummary = {
  sections: ReadonlyArray<ProfileCompletionSectionItem>;
  totalCount: number;
  completedCount: number;
  remainingCount: number;
  percent: number;
  allCompleted: boolean;
  badgeLabel: string;
};

/** Derives synchronized profile completion metrics (counts, percent, badge, state) from sections. */
export const summarizeProfileCompletion = (
  sections: ReadonlyArray<ProfileCompletionSectionItem>,
): ProfileCompletionSummary => {
  const totalCount = sections.length;
  const completedCount = sections.filter((section) => section.complete).length;
  const remainingCount = Math.max(totalCount - completedCount, 0);
  const percent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const allCompleted = totalCount > 0 && completedCount === totalCount;
  const badgeLabel = remainingCount > 0 ? `• ${remainingCount} left` : "Completed";
  return {
    sections,
    totalCount,
    completedCount,
    remainingCount,
    percent,
    allCompleted,
    badgeLabel,
  };
};

export const employeeCompletionPercent = (person: EmployeeProfileCompletionRecord) =>
  summarizeProfileCompletion(employeeCompletionSections(person)).percent;
