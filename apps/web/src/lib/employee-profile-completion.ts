export type EmployeeProfileCompletionRecord = {
  profile?: {
    dateOfBirth?: string | null;
    gender?: string | null;
    nationality?: string | null;
    addressLine1?: string | null;
    city?: string | null;
    country?: string | null;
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
  };
  tools?: unknown[];
};

const hasValues = (...values: Array<string | null | undefined>) =>
  values.every((value) => Boolean(value && !value.includes("*")));

export const employeeCompletionSections = (person: EmployeeProfileCompletionRecord) =>
  [
    {
      label: "Personal Details",
      complete: hasValues(
        person.profile?.dateOfBirth,
        person.profile?.gender,
        person.profile?.nationality,
        person.profile?.addressLine1,
        person.profile?.city,
        person.profile?.country,
      ),
    },
    {
      label: "Identity Details",
      complete: hasValues(
        person.profile?.identityDocumentType,
        person.profile?.identityIssuingCountry,
        person.profile?.identityVerificationStatus,
      ),
    },
    {
      label: "Bank Details",
      complete: hasValues(
        person.profile?.bankAccountHolderName,
        person.profile?.bankName,
        person.profile?.bankAccountType,
        person.profile?.bankVerificationStatus,
        person.profile?.bankAccountNumber,
      ),
    },
    {
      label: "Statutory Detail",
      complete: hasValues(person.profile?.governmentId, person.profile?.taxIdentifier),
    },
    { label: "Documents", complete: (person.tools?.length ?? 0) > 0 },
  ] as const;

export const employeeCompletionPercent = (person: EmployeeProfileCompletionRecord) => {
  const sections = employeeCompletionSections(person);
  return Math.round(
    (sections.filter((section) => section.complete).length / sections.length) * 100,
  );
};
