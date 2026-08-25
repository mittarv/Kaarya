import { Prisma, prisma } from "./prisma.js";
import { COUNTRY_SEEDS, countryByCode, type CountryDef } from "./countries.js";

export type CountryDto = {
  code: string;
  name: string;
  currencyCode: string;
  defaultTimezone: string;
  timezones: string[];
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

/** Read the country catalog. Relies on migrations + seed — does not mutate schema. */
export const listCountries = async (): Promise<CountryDto[]> => {
  const rows = await prisma.country.findMany({
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });

  if (rows.length === 0) {
    return COUNTRY_SEEDS.map(toDto);
  }

  return rows.map((row) => {
    const meta = countryByCode(row.code);
    return {
      code: row.code,
      name: row.name,
      currencyCode: row.currencyCode,
      defaultTimezone: row.defaultTimezone,
      timezones: asTimezones(row.timezones),
      states: meta?.states ?? [],
      postalLabel: meta?.postalLabel ?? "ZIP/Postal code",
      postalHint: meta?.postalHint ?? null,
      postalPattern: meta?.postalPattern ?? null,
    };
  });
};

export const isIndiaCountry = (country: string | null | undefined): boolean => {
  const value = country?.trim().toLowerCase();
  return value === "in" || value === "india";
};
