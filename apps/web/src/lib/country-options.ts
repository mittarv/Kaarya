export type CountryOption = {
  code: string;
  name: string;
  currencyCode: string;
  defaultTimezone: string;
  timezones: string[];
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
