import { useEffect, useState } from "react";
import { api } from "./api";
import { COUNTRY_DIAL_CODES, FALLBACK_COUNTRIES, type CountryOption } from "./country-options";
import { STATES_BY_COUNTRY } from "./country-states";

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
  GB: { postalLabel: "Postcode", postalHint: "e.g. SW1A 1AA", postalPattern: null },
  AE: { postalLabel: "Postal code", postalHint: null, postalPattern: null },
  SG: { postalLabel: "Postal code", postalHint: "6 digits", postalPattern: "^\\d{6}$" },
};

const enrich = (countries: CountryOption[]): CountryOption[] =>
  countries.map((country) => {
    const meta = POSTAL_META[country.code];
    return {
      ...country,
      states: country.states?.length ? country.states : (STATES_BY_COUNTRY[country.code] ?? []),
      dialCode: country.dialCode || COUNTRY_DIAL_CODES[country.code] || null,
      postalLabel: country.postalLabel || meta?.postalLabel || "Postal code",
      postalHint: country.postalHint ?? meta?.postalHint ?? null,
      postalPattern: country.postalPattern ?? meta?.postalPattern ?? null,
    };
  });

let cachedCountries: CountryOption[] | null = null;
let countryCatalogPromise: Promise<CountryOption[]> | null = null;

export const useCountryCatalog = () => {
  const [countries, setCountries] = useState<CountryOption[]>(
    () => cachedCountries ?? enrich(FALLBACK_COUNTRIES),
  );

  useEffect(() => {
    if (cachedCountries) {
      return;
    }
    if (!countryCatalogPromise) {
      countryCatalogPromise = api<{ success: true; data: CountryOption[] }>(
        "/api/catalog/countries",
      )
        .then((body) => {
          if (Array.isArray(body.data) && body.data.length > 0) {
            cachedCountries = enrich(body.data);
            return cachedCountries;
          }
          return enrich(FALLBACK_COUNTRIES);
        })
        .catch(() => {
          countryCatalogPromise = null;
          return enrich(FALLBACK_COUNTRIES);
        });
    }
    void countryCatalogPromise.then((data) => {
      setCountries(data);
    });
  }, []);

  return countries;
};
