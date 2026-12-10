export type AddressForm = {
  addressLine: string;
  country: string;
  state: string;
  city: string;
  postalCode: string;
};

export const emptyAddress = (): AddressForm => ({
  addressLine: "",
  country: "",
  state: "",
  city: "",
  postalCode: "",
});

export const copyAddress = (value: AddressForm): AddressForm => ({
  addressLine: value.addressLine,
  country: value.country,
  state: value.state,
  city: value.city,
  postalCode: value.postalCode,
});

export const addressesEqual = (a: AddressForm, b: AddressForm) =>
  a.addressLine === b.addressLine &&
  a.country === b.country &&
  a.state === b.state &&
  a.city === b.city &&
  a.postalCode === b.postalCode;

export const addressHasContent = (value: AddressForm) =>
  Boolean(
    value.addressLine.trim() ||
    value.country.trim() ||
    value.state.trim() ||
    value.city.trim() ||
    value.postalCode.trim(),
  );

export const shouldMirrorRegisteredOffice = (registered: AddressForm, other: AddressForm) =>
  addressHasContent(registered) && addressesEqual(registered, other);

export const applyRegisteredOfficeMirrors = (
  registeredOffice: AddressForm,
  current: { headquarters: AddressForm; corporate: AddressForm },
  sameAs: { headquarters: boolean; corporate: boolean },
  useForBoth: boolean = false,
) => ({
  headquarters:
    useForBoth || sameAs.headquarters ? copyAddress(registeredOffice) : current.headquarters,
  corporate: useForBoth || sameAs.corporate ? copyAddress(registeredOffice) : current.corporate,
});
