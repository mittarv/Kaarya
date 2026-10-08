const RESIDENTIAL_TO_PERMANENT = [
  ["addressLine1", "permanentAddressLine1"],
  ["addressLine2", "permanentAddressLine2"],
  ["city", "permanentCity"],
  ["state", "permanentState"],
  ["postalCode", "permanentPostalCode"],
  ["country", "permanentCountry"],
] as const;

type AddressForm = Record<string, string>;

export const permanentMatchesResidential = (form: AddressForm) => {
  const filled = RESIDENTIAL_TO_PERMANENT.some(([from]) => (form[from] || "").trim());
  if (!filled) return false;
  return RESIDENTIAL_TO_PERMANENT.every(([from, to]) => (form[from] || "") === (form[to] || ""));
};

export const copyResidentialToPermanent = <T extends AddressForm>(form: T): T => {
  const next: AddressForm = { ...form };
  for (const [from, to] of RESIDENTIAL_TO_PERMANENT) {
    next[to] = form[from] || "";
  }
  return next as T;
};
