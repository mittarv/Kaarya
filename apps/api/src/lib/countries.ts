export type CountrySeed = {
  code: string;
  name: string;
  currencyCode: string;
  defaultTimezone: string;
  timezones: string[];
  sortOrder: number;
};

/** Core country catalog used for company profile pickers. */
export const COUNTRY_SEEDS: CountrySeed[] = [
  {
    code: "IN",
    name: "India",
    currencyCode: "INR",
    defaultTimezone: "Asia/Kolkata",
    timezones: ["Asia/Kolkata"],
    sortOrder: 10,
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
  },
  {
    code: "GB",
    name: "United Kingdom",
    currencyCode: "GBP",
    defaultTimezone: "Europe/London",
    timezones: ["Europe/London"],
    sortOrder: 30,
  },
  {
    code: "AE",
    name: "United Arab Emirates",
    currencyCode: "AED",
    defaultTimezone: "Asia/Dubai",
    timezones: ["Asia/Dubai"],
    sortOrder: 40,
  },
  {
    code: "SG",
    name: "Singapore",
    currencyCode: "SGD",
    defaultTimezone: "Asia/Singapore",
    timezones: ["Asia/Singapore"],
    sortOrder: 50,
  },
  {
    code: "DE",
    name: "Germany",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Berlin",
    timezones: ["Europe/Berlin"],
    sortOrder: 60,
  },
  {
    code: "FR",
    name: "France",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Paris",
    timezones: ["Europe/Paris"],
    sortOrder: 70,
  },
  {
    code: "AU",
    name: "Australia",
    currencyCode: "AUD",
    defaultTimezone: "Australia/Sydney",
    timezones: ["Australia/Sydney", "Australia/Melbourne", "Australia/Perth"],
    sortOrder: 80,
  },
  {
    code: "CA",
    name: "Canada",
    currencyCode: "CAD",
    defaultTimezone: "America/Toronto",
    timezones: ["America/Toronto", "America/Vancouver", "America/Edmonton"],
    sortOrder: 90,
  },
  {
    code: "JP",
    name: "Japan",
    currencyCode: "JPY",
    defaultTimezone: "Asia/Tokyo",
    timezones: ["Asia/Tokyo"],
    sortOrder: 100,
  },
  {
    code: "CN",
    name: "China",
    currencyCode: "CNY",
    defaultTimezone: "Asia/Shanghai",
    timezones: ["Asia/Shanghai", "Asia/Hong_Kong"],
    sortOrder: 110,
  },
  {
    code: "NL",
    name: "Netherlands",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Amsterdam",
    timezones: ["Europe/Amsterdam"],
    sortOrder: 120,
  },
  {
    code: "IE",
    name: "Ireland",
    currencyCode: "EUR",
    defaultTimezone: "Europe/Dublin",
    timezones: ["Europe/Dublin"],
    sortOrder: 130,
  },
  {
    code: "SA",
    name: "Saudi Arabia",
    currencyCode: "SAR",
    defaultTimezone: "Asia/Riyadh",
    timezones: ["Asia/Riyadh"],
    sortOrder: 140,
  },
  {
    code: "ZA",
    name: "South Africa",
    currencyCode: "ZAR",
    defaultTimezone: "Africa/Johannesburg",
    timezones: ["Africa/Johannesburg"],
    sortOrder: 150,
  },
];
