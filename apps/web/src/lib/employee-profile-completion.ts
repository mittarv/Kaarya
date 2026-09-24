export type EmployeeProfileCompletionRecord = {
  phone?: string | null;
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
  const personal = sectionProgress(
    person.phone ?? person.profile?.phone,
    person.profile?.dateOfBirth,
    person.profile?.gender,
    person.profile?.addressLine1,
    person.profile?.city,
    person.profile?.country,
    person.profile?.emergencyContactName,
    person.profile?.emergencyContactPhone,
  );

  const identity = sectionProgress(
    person.profile?.identityDocumentType,
    person.profile?.identityIssuingCountry,
    person.profile?.identityVerificationStatus,
  );

  const bank = sectionProgress(
    person.profile?.bankAccountHolderName,
    person.profile?.bankName,
    person.profile?.bankAccountType,
    person.profile?.bankVerificationStatus,
    person.profile?.bankAccountNumber,
  );

  const statutory = sectionProgress(person.profile?.governmentId, person.profile?.taxIdentifier);
  const documents = sectionProgress(
    Array.isArray(person.documents) && person.documents.length > 0 ? "uploaded" : undefined,
  );

  return [
    { label: "Personal Details", ...personal },
    { label: "Identity Details", ...identity },
    { label: "Bank Details", ...bank },
    { label: "Statutory Detail", ...statutory },
    { label: "Documents", ...documents },
  ] as const;
};

export const employeeCompletionPercent = (person: EmployeeProfileCompletionRecord) => {
  const sections = employeeCompletionSections(person);
  const completed = sections.filter((section) => section.complete).length;
  return sections.length ? Math.round((completed / sections.length) * 100) : 0;
};
