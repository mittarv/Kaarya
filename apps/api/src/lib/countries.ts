import { REST_COUNTRIES } from "./country-rest.js";

export type StateOption = { code: string; name: string };

export type CountryDef = {
  code: string;
  name: string;
  currencyCode: string;
  defaultTimezone: string;
  timezones: string[];
  sortOrder: number;
  states?: StateOption[];
  postalPattern?: string;
  postalLabel: string;
  postalHint?: string;
  dialCode?: string;
};

/** Alias used by the DB country catalog seed. */
export type CountrySeed = CountryDef;

const s = (code: string, name: string): StateOption => ({ code, name });

export const IN_STATES: StateOption[] = [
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

const CORE_COUNTRIES: CountryDef[] = [
  {
    code: "IN",
    name: "India",
    currencyCode: "INR",
    defaultTimezone: "Asia/Kolkata",
    timezones: ["Asia/Kolkata"],
    sortOrder: 10,
    states: IN_STATES,
    postalPattern: "^\\d{6}$",
    postalLabel: "PIN code",
    postalHint: "6 digits",
  },
  {
    code: "US",
    name: "United States",
    currencyCode: "USD",
    defaultTimezone: "America/New_York",
    timezones: [
      "America/New_York",
      "America/Chicago",
      "America/Denver",
      "America/Los_Angeles",
      "America/Phoenix",
      "Pacific/Honolulu",
    ],
    sortOrder: 20,
    states: US_STATES,
    postalPattern: "^\\d{5}(?:-\\d{4})?$",
    postalLabel: "ZIP code",
    postalHint: "12345 or 12345-6789",
    dialCode: "+1",
  },
  {
    code: "GB",
    name: "United Kingdom",
    currencyCode: "GBP",
    defaultTimezone: "Europe/London",
    timezones: ["Europe/London"],
    sortOrder: 30,
    postalPattern: "^[A-Z]{1,2}\\d[A-Z\\d]?\\s*\\d[A-Z]{2}$",
    postalLabel: "Postcode",
    postalHint: "e.g. SW1A 1AA",
    dialCode: "+44",
  },
  {
    code: "AE",
    name: "United Arab Emirates",
    currencyCode: "AED",
    defaultTimezone: "Asia/Dubai",
    timezones: ["Asia/Dubai"],
    sortOrder: 40,
    postalLabel: "Postal code",
  },
  {
    code: "SG",
    name: "Singapore",
    currencyCode: "SGD",
    defaultTimezone: "Asia/Singapore",
    timezones: ["Asia/Singapore"],
    sortOrder: 50,
    postalPattern: "^\\d{6}$",
    postalLabel: "Postal code",
    postalHint: "6 digits",
  },
  {
    code: "AU",
    name: "Australia",
    currencyCode: "AUD",
    defaultTimezone: "Australia/Sydney",
    timezones: ["Australia/Sydney", "Australia/Melbourne", "Australia/Perth"],
    sortOrder: 80,
    postalPattern: "^\\d{4}$",
    postalLabel: "Postcode",
    postalHint: "4 digits",
  },
  {
    code: "CA",
    name: "Canada",
    currencyCode: "CAD",
    defaultTimezone: "America/Toronto",
    timezones: ["America/Toronto", "America/Vancouver", "America/Edmonton"],
    sortOrder: 90,
    postalPattern: "^[A-Z]\\d[A-Z]\\s?\\d[A-Z]\\d$",
    postalLabel: "Postal code",
    postalHint: "e.g. K1A 0B1",
  },
  {
    code: "DE",
    name: "Germany",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Berlin",
    timezones: ["Europe/Berlin"],
    sortOrder: 60,
    postalPattern: "^\\d{5}$",
    postalLabel: "Postal code",
    postalHint: "5 digits",
  },
  {
    code: "FR",
    name: "France",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Paris",
    timezones: ["Europe/Paris"],
    sortOrder: 70,
    postalPattern: "^\\d{5}$",
    postalLabel: "Postal code",
    postalHint: "5 digits",
  },
  {
    code: "JP",
    name: "Japan",
    currencyCode: "JPY",
    defaultTimezone: "Asia/Tokyo",
    timezones: ["Asia/Tokyo"],
    sortOrder: 100,
    postalPattern: "^\\d{3}-?\\d{4}$",
    postalLabel: "Postal code",
  },
  {
    code: "NL",
    name: "Netherlands",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Amsterdam",
    timezones: ["Europe/Amsterdam"],
    sortOrder: 120,
    postalPattern: "^\\d{4}\\s?[A-Z]{2}$",
    postalLabel: "Postcode",
  },
  {
    code: "IE",
    name: "Ireland",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Dublin",
    timezones: ["Europe/Dublin"],
    sortOrder: 130,
    postalLabel: "Eircode",
  },
  {
    code: "CN",
    name: "China",
    currencyCode: "CNY",
    defaultTimezone: "Asia/Shanghai",
    timezones: ["Asia/Shanghai", "Asia/Hong_Kong"],
    sortOrder: 110,
    postalPattern: "^\\d{6}$",
    postalLabel: "Postal code",
    postalHint: "6 digits",
  },
  {
    code: "SA",
    name: "Saudi Arabia",
    currencyCode: "SAR",
    defaultTimezone: "Asia/Riyadh",
    timezones: ["Asia/Riyadh"],
    sortOrder: 140,
    postalLabel: "Postal code",
  },
  {
    code: "ZA",
    name: "South Africa",
    currencyCode: "ZAR",
    defaultTimezone: "Africa/Johannesburg",
    timezones: ["Africa/Johannesburg"],
    sortOrder: 150,
    postalPattern: "^\\d{4}$",
    postalLabel: "Postal code",
    postalHint: "4 digits",
  },
];

const CORE_DIAL: Record<string, string> = {
  IN: "+91",
  US: "+1",
  GB: "+44",
  AE: "+971",
  SG: "+65",
  AU: "+61",
  CA: "+1",
  DE: "+49",
  FR: "+33",
  JP: "+81",
  NL: "+31",
  IE: "+353",
  CN: "+86",
  SA: "+966",
  ZA: "+27",
};

export const COUNTRIES: CountryDef[] = [...CORE_COUNTRIES, ...REST_COUNTRIES].map((country) => ({
  ...country,
  dialCode: country.dialCode || CORE_DIAL[country.code],
}));

export const countryByCode = (code: string | null | undefined) => {
  if (!code) {
    return undefined;
  }
  return COUNTRIES.find((country) => country.code === code.trim().toUpperCase());
};

export const isSupportedCountry = (code: string) => Boolean(countryByCode(code));

/** Resolve a country code from ISO code or display name (e.g. "India" → "IN"). */
export const resolveCountryCode = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return null;
  }
  const upper = trimmed.toUpperCase();
  if (isSupportedCountry(upper)) {
    return upper;
  }
  const lower = trimmed.toLowerCase();
  const byName = COUNTRIES.find((country) => country.name.toLowerCase() === lower);
  return byName?.code ?? null;
};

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
  return found?.code ?? null;
};

export const serializeCountries = () =>
  COUNTRIES.map((country) => ({
    code: country.code,
    name: country.name,
    currencyCode: country.currencyCode,
    defaultTimezone: country.defaultTimezone,
    timezones: country.timezones,
    states: country.states ?? [],
    postalLabel: country.postalLabel,
    postalHint: country.postalHint ?? null,
    postalPattern: country.postalPattern ?? null,
  }));

export const COUNTRY_SEEDS: CountrySeed[] = COUNTRIES;
