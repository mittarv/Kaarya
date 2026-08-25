import { countryByCode, isSupportedCountry, matchState } from "../../lib/countries.js";

export const COMPANY_MESSAGES = {
  nameRequired: "Company name is required.",
  nameInvalid: "Please enter a valid company name.",
  parentSelf: "A company cannot be its own parent.",
  parentCycle: "That parent company would create a circular relationship.",
  parentMissing: "Parent company was not found in this organization.",
  countryInvalid: "Country must be a supported country.",
  stateInvalid: "State should match the selected country.",
  stateRequired: "State is required for the selected country.",
  postalInvalid: "ZIP/Postal code is not valid for the selected country.",
  addressLineRequired: "Complete address is required.",
  cityRequired: "City is required.",
  fieldsInvalid: "Please correct the highlighted fields.",
} as const;

export type AddressInput = {
  addressLine?: string | null;
  country?: string | null;
  state?: string | null;
  city?: string | null;
  postalCode?: string | null;
};

export type CompanyUpdateInput = {
  name?: unknown;
  parentCompanyId?: unknown;
  removeLogo?: unknown;
  logoDataUrl?: unknown;
  registeredOffice?: unknown;
  headquarters?: unknown;
  corporate?: unknown;
};

export type ValidatedAddress = {
  addressLine: string;
  country: string;
  state: string | null;
  city: string | null;
  postalCode: string | null;
};

export type ValidatedCompanyUpdate = {
  name: string;
  parentCompanyId: string | null;
  removeLogo: boolean;
  logoDataUrl: string | null;
  registeredOffice: ValidatedAddress | null;
  headquarters: ValidatedAddress | null;
  corporate: ValidatedAddress | null;
};

const blank = (value: unknown) => {
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length ? trimmed : null;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

export const parentWouldCycle = (
  companyId: string,
  parentId: string,
  chain: Map<string, string | null>,
) => {
  if (parentId === companyId) {
    return true;
  }
  const seen = new Set<string>();
  let current: string | null = parentId;
  while (current) {
    if (current === companyId || seen.has(current)) {
      return true;
    }
    seen.add(current);
    current = chain.has(current) ? (chain.get(current) ?? null) : null;
  }
  return false;
};

export const validateAddress = (
  value: unknown,
  prefix: string,
): { address: ValidatedAddress | null; fields: Record<string, string> } => {
  const fields: Record<string, string> = {};
  if (value === undefined || value === null) {
    return { address: null, fields };
  }
  if (!isRecord(value)) {
    fields[prefix] = COMPANY_MESSAGES.fieldsInvalid;
    return { address: null, fields };
  }

  const addressLine = blank(value.addressLine);
  const country = blank(value.country)?.toUpperCase() ?? null;
  const state = blank(value.state);
  const city = blank(value.city);
  const postalCode = blank(value.postalCode)?.toUpperCase() ?? null;

  if (!addressLine && !country && !state && !city && !postalCode) {
    return { address: null, fields };
  }

  if (!addressLine) {
    fields[`${prefix}.addressLine`] = COMPANY_MESSAGES.addressLineRequired;
  }
  if (!city) {
    fields[`${prefix}.city`] = COMPANY_MESSAGES.cityRequired;
  }
  if (!country) {
    fields[`${prefix}.country`] = COMPANY_MESSAGES.countryInvalid;
    return { address: null, fields };
  }
  if (!isSupportedCountry(country)) {
    fields[`${prefix}.country`] = COMPANY_MESSAGES.countryInvalid;
    return { address: null, fields };
  }

  const def = countryByCode(country)!;
  if (def.states?.length) {
    if (!state) {
      fields[`${prefix}.state`] = COMPANY_MESSAGES.stateRequired;
    } else if (!matchState(country, state)) {
      fields[`${prefix}.state`] = COMPANY_MESSAGES.stateInvalid;
    }
  }

  if (postalCode && def.postalPattern) {
    if (!new RegExp(def.postalPattern, "i").test(postalCode)) {
      fields[`${prefix}.postalCode`] = COMPANY_MESSAGES.postalInvalid;
    }
  } else if (postalCode && postalCode.length > 16) {
    fields[`${prefix}.postalCode`] = COMPANY_MESSAGES.postalInvalid;
  }

  if (Object.keys(fields).length) {
    return { address: null, fields };
  }

  return {
    address: {
      addressLine: addressLine!,
      country,
      state: matchState(country, state) ?? state,
      city,
      postalCode,
    },
    fields,
  };
};

export const validateCompanyUpdate = (
  input: CompanyUpdateInput,
): { values: ValidatedCompanyUpdate | null; fields: Record<string, string> } => {
  const fields: Record<string, string> = {};
  const name = blank(input.name);
  if (!name) {
    fields.name = COMPANY_MESSAGES.nameRequired;
  } else if (name.length < 2 || name.length > 191) {
    fields.name = COMPANY_MESSAGES.nameInvalid;
  }

  let parentCompanyId: string | null = null;
  if (input.parentCompanyId !== undefined && input.parentCompanyId !== null) {
    if (typeof input.parentCompanyId !== "string" || !input.parentCompanyId.trim()) {
      parentCompanyId = null;
    } else {
      parentCompanyId = input.parentCompanyId.trim();
    }
  }

  const registered = validateAddress(input.registeredOffice, "registeredOffice");
  const headquarters = validateAddress(input.headquarters, "headquarters");
  const corporate = validateAddress(input.corporate, "corporate");
  Object.assign(fields, registered.fields, headquarters.fields, corporate.fields);

  const logoDataUrl = typeof input.logoDataUrl === "string" ? input.logoDataUrl.trim() : null;
  const removeLogo = input.removeLogo === true;

  if (Object.keys(fields).length) {
    return { values: null, fields };
  }

  return {
    values: {
      name: name!,
      parentCompanyId,
      removeLogo,
      logoDataUrl: logoDataUrl || null,
      registeredOffice: registered.address,
      headquarters: headquarters.address,
      corporate: corporate.address,
    },
    fields,
  };
};
