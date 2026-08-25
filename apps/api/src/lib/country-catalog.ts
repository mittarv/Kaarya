import { Prisma, prisma } from "./prisma.js";
import { COUNTRY_SEEDS, type CountrySeed } from "./countries.js";

export type CountryDto = {
  code: string;
  name: string;
  currencyCode: string;
  defaultTimezone: string;
  timezones: string[];
};

const asTimezones = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
};

const toDto = (country: CountrySeed): CountryDto => ({
  code: country.code,
  name: country.name,
  currencyCode: country.currencyCode,
  defaultTimezone: country.defaultTimezone,
  timezones: country.timezones,
});

const ensureTable = async () => {
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS \`hrms_ce_countries\` (
      \`id\` VARCHAR(191) NOT NULL,
      \`code\` CHAR(2) NOT NULL,
      \`name\` VARCHAR(100) NOT NULL,
      \`currencyCode\` CHAR(3) NOT NULL,
      \`defaultTimezone\` VARCHAR(64) NOT NULL,
      \`timezones\` JSON NOT NULL,
      \`sortOrder\` INTEGER NOT NULL DEFAULT 0,
      \`createdAt\` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      \`updatedAt\` DATETIME(3) NOT NULL,
      UNIQUE INDEX \`hrms_ce_countries_code_key\`(\`code\`),
      INDEX \`hrms_ce_countries_sortOrder_name_idx\`(\`sortOrder\`, \`name\`),
      PRIMARY KEY (\`id\`)
    ) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
  `);
};

const seedRows = async () => {
  for (const country of COUNTRY_SEEDS) {
    await prisma.country.upsert({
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
    });
  }
};

/** Ensures the countries table exists and is populated, then returns the catalog. */
export const listCountries = async (): Promise<CountryDto[]> => {
  try {
    await ensureTable();
    const count = await prisma.country.count();
    if (count === 0) {
      await seedRows();
    }

    const rows = await prisma.country.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });

    return rows.map((row) => ({
      code: row.code,
      name: row.name,
      currencyCode: row.currencyCode,
      defaultTimezone: row.defaultTimezone,
      timezones: asTimezones(row.timezones),
    }));
  } catch {
    // Shared DB may block DDL; still serve the catalog so the company form works.
    return COUNTRY_SEEDS.map(toDto);
  }
};
