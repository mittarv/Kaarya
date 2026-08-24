import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";

/**
 * First-run setup creates the instance superadmin through the superadmin app.
 * This script is a no-op placeholder so `pnpm db:seed` stays a valid command.
 */
const main = async () => {
  await prisma.$queryRaw`SELECT 1`;
  logger.info("No seed data. Open the superadmin app to create the instance superadmin.");
};

void main()
  .catch((error) => {
    logger.error({ err: error }, "Seed failed");
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
