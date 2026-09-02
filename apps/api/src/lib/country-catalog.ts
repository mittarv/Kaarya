import { Prisma, prisma } from "./prisma.js";
import { COUNTRY_SEEDS, type CountryDef } from "./countries.js";

export type CountryDto = {
  code: string;
  name: string;
  currencyCode: string;
  defaultTimezone: string;
  timezones: string[];
  dialCode: string | null;
  states: Array<{ code: string; name: string }>;
  postalLabel: string;
  postalHint: string | null;
  postalPattern: string | null;
};

const asTimezones = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
};

const toDto = (country: CountryDef): CountryDto => ({
  code: country.code,
  name: country.name,
  currencyCode: country.currencyCode,
  defaultTimezone: country.defaultTimezone,
  timezones: country.timezones,
  dialCode: country.dialCode ?? null,
  states: country.states ?? [],
  postalLabel: country.postalLabel,
  postalHint: country.postalHint ?? null,
  postalPattern: country.postalPattern ?? null,
});

/** Seed / upsert the country catalog. Call from `db:seed`, not from request handlers. */
export const seedCountries = async (): Promise<CountryDto[]> => {
  await Promise.all(
    COUNTRY_SEEDS.map((country) =>
      prisma.country.upsert({
        where: { code: country.code },
        create: {
          code: country.code,
          name: country.name,
          currencyCode: country.currencyCode,
          defaultTimezone: country.defaultTimezone,
          timezones: country.timezones as Prisma.InputJsonValue,
          sortOrder: country.sortOrder,
        },
        update: {
          name: country.name,
          currencyCode: country.currencyCode,
          defaultTimezone: country.defaultTimezone,
          timezones: country.timezones as Prisma.InputJsonValue,
          sortOrder: country.sortOrder,
        },
      }),
    ),
  );
  return listCountries();
};

/** Read the country catalog. Seeded rows overlay the in-code catalog so new countries appear without re-seed. */
export const listCountries = async (): Promise<CountryDto[]> => {
  const rows = await prisma.country.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  const dbByCode = new Map(rows.map((row) => [row.code, row]));

  return COUNTRY_SEEDS.map((country) => {
    const row = dbByCode.get(country.code);
    const base = toDto(country);
    if (!row) return base;
    const zones = asTimezones(row.timezones);
    return {
      ...base,
      name: row.name,
      currencyCode: row.currencyCode,
      defaultTimezone: row.defaultTimezone,
      timezones: zones.length ? zones : country.timezones,
    };
  }).toSorted((left, right) => left.name.localeCompare(right.name));
};

export const isIndiaCountry = (country: string | null | undefined): boolean => {
  const value = country?.trim().toLowerCase();
  return value === "in" || value === "india";
};
