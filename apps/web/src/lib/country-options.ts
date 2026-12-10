export const CURRENCY_NAMES: Record<string, string> = {
  INR: "Indian Rupee",
  USD: "US Dollar",
  GBP: "British Pound",
  AED: "UAE Dirham",
  SGD: "Singapore Dollar",
  EUR: "Euro",
  AUD: "Australian Dollar",
  CAD: "Canadian Dollar",
  JPY: "Japanese Yen",
  CNY: "Chinese Yuan",
  SAR: "Saudi Riyal",
  ZAR: "South African Rand",
};

export const currencySelectOptions = (codes: Iterable<string>) => {
  const unique = Array.from(new Set(Array.from(codes).filter(Boolean))).toSorted();
  return unique.map((code) => ({
    value: code,
    label: CURRENCY_NAMES[code] ?? code,
  }));
};

export type CountryOption = {
  code: string;
  name: string;
  currencyCode: string;
  defaultTimezone: string;
  timezones: string[];
  dialCode?: string | null;
  postalLabel?: string;
  postalHint?: string | null;
  postalPattern?: string | null;
  states?: Array<{ code: string; name: string } | string>;
};

/** E.164 country calling codes for phone placeholders / prefixes. */
export const COUNTRY_DIAL_CODES: Record<string, string> = {
  IN: "+91",
  US: "+1",
  GB: "+44",
  AE: "+971",
  SG: "+65",
  DE: "+49",
  FR: "+33",
  AU: "+61",
  CA: "+1",
  JP: "+81",
  CN: "+86",
  NL: "+31",
  IE: "+353",
  SA: "+966",
  ZA: "+27",
};

/** Client fallback when `/api/catalog/countries` fails or has not loaded yet. */
export const FALLBACK_COUNTRIES: CountryOption[] = [
  {
    code: "IN",
    name: "India",
    currencyCode: "INR",
    defaultTimezone: "Asia/Kolkata",
    timezones: ["Asia/Kolkata"],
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
  },
  {
    code: "GB",
    name: "United Kingdom",
    currencyCode: "GBP",
    defaultTimezone: "Europe/London",
    timezones: ["Europe/London"],
  },
  {
    code: "AE",
    name: "United Arab Emirates",
    currencyCode: "AED",
    defaultTimezone: "Asia/Dubai",
    timezones: ["Asia/Dubai"],
  },
  {
    code: "SG",
    name: "Singapore",
    currencyCode: "SGD",
    defaultTimezone: "Asia/Singapore",
    timezones: ["Asia/Singapore"],
  },
  {
    code: "DE",
    name: "Germany",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Berlin",
    timezones: ["Europe/Berlin"],
  },
  {
    code: "FR",
    name: "France",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Paris",
    timezones: ["Europe/Paris"],
  },
  {
    code: "AU",
    name: "Australia",
    currencyCode: "AUD",
    defaultTimezone: "Australia/Sydney",
    timezones: ["Australia/Sydney", "Australia/Melbourne", "Australia/Perth"],
  },
  {
    code: "CA",
    name: "Canada",
    currencyCode: "CAD",
    defaultTimezone: "America/Toronto",
    timezones: ["America/Toronto", "America/Vancouver", "America/Edmonton"],
  },
  {
    code: "JP",
    name: "Japan",
    currencyCode: "JPY",
    defaultTimezone: "Asia/Tokyo",
    timezones: ["Asia/Tokyo"],
  },
  {
    code: "CN",
    name: "China",
    currencyCode: "CNY",
    defaultTimezone: "Asia/Shanghai",
    timezones: ["Asia/Shanghai", "Asia/Hong_Kong"],
  },
  {
    code: "NL",
    name: "Netherlands",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Amsterdam",
    timezones: ["Europe/Amsterdam"],
  },
  {
    code: "IE",
    name: "Ireland",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Dublin",
    timezones: ["Europe/Dublin"],
  },
  {
    code: "SA",
    name: "Saudi Arabia",
    currencyCode: "SAR",
    defaultTimezone: "Asia/Riyadh",
    timezones: ["Asia/Riyadh"],
  },
  {
    code: "ZA",
    name: "South Africa",
    currencyCode: "ZAR",
    defaultTimezone: "Africa/Johannesburg",
    timezones: ["Africa/Johannesburg"],
  },
];

export const isIndiaCountry = (country: string | null | undefined): boolean => {
  const value = country?.trim().toLowerCase();
  return value === "in" || value === "india";
};

export const findCountryOption = (
  countries: CountryOption[],
  value: string | null | undefined,
): CountryOption | null => {
  const raw = value?.trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  return (
    countries.find((country) => country.code.toLowerCase() === lower) ??
    countries.find((country) => country.name.toLowerCase() === lower) ??
    null
  );
};

export const dialCodeForCountry = (
  countries: CountryOption[],
  value: string | null | undefined,
): string | null => {
  const match = findCountryOption(countries, value);
  if (!match) return null;
  if (match.dialCode) return match.dialCode;
  return COUNTRY_DIAL_CODES[match.code.toUpperCase()] ?? null;
};

const dialCodesLongestFirst = () =>
  [...new Set(Object.values(COUNTRY_DIAL_CODES))].toSorted((a, b) => b.length - a.length);

/** Calling code already present on the number, if it matches a known prefix. */
export const matchingDialCode = (phone: string | null | undefined): string | null => {
  const compact = (phone?.trim() ?? "").replace(/[\s()-]/g, "");
  if (!compact.startsWith("+")) return null;
  return dialCodesLongestFirst().find((dial) => compact.startsWith(dial)) ?? null;
};

/** Split a stored phone into its calling code and the national number. */
export const splitPhone = (phone: string | null | undefined, fallbackDial = "+91") => {
  const trimmed = phone?.trim() ?? "";
  const dials = dialCodesLongestFirst();
  const knownFallback = dials.includes(fallbackDial) ? fallbackDial : "+91";
  if (!trimmed) {
    return { dial: knownFallback, national: "" };
  }
  const matched = matchingDialCode(trimmed);
  if (matched) {
    const compact = trimmed.replace(/[\s()-]/g, "");
    return { dial: matched, national: compact.slice(matched.length) };
  }
  return { dial: knownFallback, national: trimmed.replace(/^\+/, "") };
};

/** True when the phone is empty or only contains a known dial-code prefix. */
export const isDialCodeOnlyPhone = (phone: string | null | undefined): boolean => {
  const trimmed = phone?.trim() ?? "";
  if (!trimmed) return true;
  const normalized = trimmed.replace(/[\s()-]/g, "");
  return Object.values(COUNTRY_DIAL_CODES).some((code) => normalized === code);
};

export const withCountryDialCode = (
  phone: string,
  previousDial: string | null,
  nextDial: string | null,
): string => {
  if (!nextDial) return phone;
  const trimmed = phone.trim();
  if (!trimmed || isDialCodeOnlyPhone(trimmed)) {
    return nextDial;
  }
  if (previousDial) {
    const escaped = previousDial.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const prefix = new RegExp(`^${escaped}[\\s-]*`);
    if (prefix.test(trimmed)) {
      const rest = trimmed.replace(prefix, "").trim();
      return rest ? `${nextDial} ${rest}` : nextDial;
    }
  }
  return phone;
};
