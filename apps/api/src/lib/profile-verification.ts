const comparable = (value: string | null | undefined) => value?.trim() || "";

export const profileTextChanged = (
  next: string | null | undefined,
  current: string | null | undefined,
) => next !== undefined && comparable(next) !== comparable(current);

type ProfileNumbers = {
  governmentId?: string | null;
  identityDocumentType?: string | null;
  bankAccountNumber?: string | null;
  bankCode?: string | null;
  taxIdentifier?: string | null;
  uan?: string | null;
  pfNumber?: string | null;
  esicNumber?: string | null;
};

/** Reset verified/pending status when identity or bank numbers change. */
export const verificationResetsForNumberChange = (input: {
  current: ProfileNumbers | null | undefined;
  next: ProfileNumbers;
  explicitIdentityStatus?: string | null;
  explicitBankStatus?: string | null;
}) => {
  const current = input.current ?? {};
  const identityChanged =
    profileTextChanged(input.next.governmentId, current.governmentId) ||
    profileTextChanged(input.next.identityDocumentType, current.identityDocumentType);
  const bankChanged =
    profileTextChanged(input.next.bankAccountNumber, current.bankAccountNumber) ||
    profileTextChanged(input.next.bankCode, current.bankCode);
  const resets: {
    identityVerificationStatus?: string;
    bankVerificationStatus?: string;
  } = {};
  if (identityChanged && input.explicitIdentityStatus === undefined) {
    resets.identityVerificationStatus = "unverified";
  }
  if (bankChanged && input.explicitBankStatus === undefined) {
    resets.bankVerificationStatus = "unverified";
  }
  return resets;
};
