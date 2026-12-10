import { FALLBACK_COUNTRIES } from "./country-options";
import { STATES_BY_COUNTRY } from "./country-states";
import type { CountryOption } from "./types";

const POSTAL_META: Record<
  string,
  Pick<CountryOption, "postalLabel" | "postalHint" | "postalPattern">
> = {
  IN: { postalLabel: "PIN code", postalHint: "6 digits", postalPattern: "^\\d{6}$" },
  US: {
    postalLabel: "ZIP code",
    postalHint: "12345 or 12345-6789",
    postalPattern: "^\\d{5}(?:-\\d{4})?$",
  },
};

/** Client fallback when `/api/catalog/countries` fails or has not loaded yet. */
export const countryCatalogFallback = (): CountryOption[] =>
  FALLBACK_COUNTRIES.map((country) => ({
    code: country.code,
    name: country.name,
    currencyCode: country.currencyCode,
    defaultTimezone: country.defaultTimezone,
    timezones: country.timezones,
    states: STATES_BY_COUNTRY[country.code] ?? [],
    postalLabel: POSTAL_META[country.code]?.postalLabel ?? "ZIP/Postal code",
    postalHint: POSTAL_META[country.code]?.postalHint ?? null,
    postalPattern: POSTAL_META[country.code]?.postalPattern ?? null,
  }));
