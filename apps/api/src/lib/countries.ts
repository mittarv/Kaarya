export type StateOption = { code: string; name: string };

export type CountryDef = {
  code: string;
  name: string;
  states?: StateOption[];
  postalPattern?: string;
  postalLabel: string;
  postalHint?: string;
};

const s = (code: string, name: string): StateOption => ({ code, name });

const IN_STATES: StateOption[] = [
  s("AP", "Andhra Pradesh"),
  s("AR", "Arunachal Pradesh"),
  s("AS", "Assam"),
  s("BR", "Bihar"),
  s("CT", "Chhattisgarh"),
  s("GA", "Goa"),
  s("GJ", "Gujarat"),
  s("HR", "Haryana"),
  s("HP", "Himachal Pradesh"),
  s("JH", "Jharkhand"),
  s("KA", "Karnataka"),
  s("KL", "Kerala"),
  s("MP", "Madhya Pradesh"),
  s("MH", "Maharashtra"),
  s("MN", "Manipur"),
  s("ML", "Meghalaya"),
  s("MZ", "Mizoram"),
  s("NL", "Nagaland"),
  s("OR", "Odisha"),
  s("PB", "Punjab"),
  s("RJ", "Rajasthan"),
  s("SK", "Sikkim"),
  s("TN", "Tamil Nadu"),
  s("TS", "Telangana"),
  s("TR", "Tripura"),
  s("UP", "Uttar Pradesh"),
  s("UK", "Uttarakhand"),
  s("WB", "West Bengal"),
  s("AN", "Andaman and Nicobar Islands"),
  s("CH", "Chandigarh"),
  s("DH", "Dadra and Nagar Haveli and Daman and Diu"),
  s("DL", "Delhi"),
  s("JK", "Jammu and Kashmir"),
  s("LA", "Ladakh"),
  s("LD", "Lakshadweep"),
  s("PY", "Puducherry"),
];

const US_STATES: StateOption[] = [
  s("AL", "Alabama"),
  s("AK", "Alaska"),
  s("AZ", "Arizona"),
  s("AR", "Arkansas"),
  s("CA", "California"),
  s("CO", "Colorado"),
  s("CT", "Connecticut"),
  s("DE", "Delaware"),
  s("DC", "District of Columbia"),
  s("FL", "Florida"),
  s("GA", "Georgia"),
  s("HI", "Hawaii"),
  s("ID", "Idaho"),
  s("IL", "Illinois"),
  s("IN", "Indiana"),
  s("IA", "Iowa"),
  s("KS", "Kansas"),
  s("KY", "Kentucky"),
  s("LA", "Louisiana"),
  s("ME", "Maine"),
  s("MD", "Maryland"),
  s("MA", "Massachusetts"),
  s("MI", "Michigan"),
  s("MN", "Minnesota"),
  s("MS", "Mississippi"),
  s("MO", "Missouri"),
  s("MT", "Montana"),
  s("NE", "Nebraska"),
  s("NV", "Nevada"),
  s("NH", "New Hampshire"),
  s("NJ", "New Jersey"),
  s("NM", "New Mexico"),
  s("NY", "New York"),
  s("NC", "North Carolina"),
  s("ND", "North Dakota"),
  s("OH", "Ohio"),
  s("OK", "Oklahoma"),
  s("OR", "Oregon"),
  s("PA", "Pennsylvania"),
  s("RI", "Rhode Island"),
  s("SC", "South Carolina"),
  s("SD", "South Dakota"),
  s("TN", "Tennessee"),
  s("TX", "Texas"),
  s("UT", "Utah"),
  s("VT", "Vermont"),
  s("VA", "Virginia"),
  s("WA", "Washington"),
  s("WV", "West Virginia"),
  s("WI", "Wisconsin"),
  s("WY", "Wyoming"),
];

export const COUNTRIES: CountryDef[] = [
  {
    code: "IN",
    name: "India",
    states: IN_STATES,
    postalPattern: "^\\d{6}$",
    postalLabel: "PIN code",
    postalHint: "6 digits",
  },
  {
    code: "US",
    name: "United States",
    states: US_STATES,
    postalPattern: "^\\d{5}(?:-\\d{4})?$",
    postalLabel: "ZIP code",
    postalHint: "12345 or 12345-6789",
  },
  {
    code: "GB",
    name: "United Kingdom",
    postalPattern: "^[A-Z]{1,2}\\d[A-Z\\d]?\\s*\\d[A-Z]{2}$",
    postalLabel: "Postcode",
    postalHint: "e.g. SW1A 1AA",
  },
  {
    code: "AE",
    name: "United Arab Emirates",
    postalLabel: "Postal code",
  },
  {
    code: "SG",
    name: "Singapore",
    postalPattern: "^\\d{6}$",
    postalLabel: "Postal code",
    postalHint: "6 digits",
  },
  {
    code: "AU",
    name: "Australia",
    postalPattern: "^\\d{4}$",
    postalLabel: "Postcode",
    postalHint: "4 digits",
  },
  {
    code: "CA",
    name: "Canada",
    postalPattern: "^[A-Z]\\d[A-Z]\\s?\\d[A-Z]\\d$",
    postalLabel: "Postal code",
    postalHint: "e.g. K1A 0B1",
  },
  {
    code: "DE",
    name: "Germany",
    postalPattern: "^\\d{5}$",
    postalLabel: "Postal code",
    postalHint: "5 digits",
  },
  {
    code: "FR",
    name: "France",
    postalPattern: "^\\d{5}$",
    postalLabel: "Postal code",
    postalHint: "5 digits",
  },
  {
    code: "JP",
    name: "Japan",
    postalPattern: "^\\d{3}-?\\d{4}$",
    postalLabel: "Postal code",
  },
  {
    code: "NL",
    name: "Netherlands",
    postalPattern: "^\\d{4}\\s?[A-Z]{2}$",
    postalLabel: "Postcode",
  },
  {
    code: "IE",
    name: "Ireland",
    postalLabel: "Eircode",
  },
];

export const countryByCode = (code: string | null | undefined) => {
  if (!code) {
    return undefined;
  }
  return COUNTRIES.find((country) => country.code === code.trim().toUpperCase());
};

export const isSupportedCountry = (code: string) => Boolean(countryByCode(code));

export const matchState = (countryCode: string, state: string | null) => {
  const def = countryByCode(countryCode);
  if (!state) {
    return null;
  }
  if (!def?.states?.length) {
    return state;
  }
  const needle = state.trim().toLowerCase();
  const found = def.states.find(
    (row) => row.code.toLowerCase() === needle || row.name.toLowerCase() === needle,
  );
  return found?.name ?? null;
};

export const serializeCountries = () =>
  COUNTRIES.map((country) => ({
    code: country.code,
    name: country.name,
    states: country.states ?? [],
    postalLabel: country.postalLabel,
    postalHint: country.postalHint ?? null,
    postalPattern: country.postalPattern ?? null,
  }));
