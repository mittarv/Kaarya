import { logger } from "../lib/logger.js";
import { listCountries } from "../lib/country-catalog.js";
import { prisma } from "../lib/prisma.js";

/**
 * Seeds reference data. Instance superadmin is created through the superadmin app.
 */
const main = async () => {
  const countries = await listCountries();
  logger.info({ countries: countries.length }, "Seeded country catalog");
};

void main()
  .catch((error) => {
    logger.error({ err: error }, "Seed failed");
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
