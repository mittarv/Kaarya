import { logger } from "../lib/logger.js";
import { PERMISSIONS } from "../lib/permissions.js";
import { prisma } from "../lib/prisma.js";

/**
 * Seeds the permission registry. Permissions are defined by application code, so
 * this runs on every deploy and is idempotent.
 *
 * Roles are deliberately not seeded here: they belong to an organization and are
 * created from templates when an organization is created.
 */
async function main(): Promise<void> {
  const upserts = PERMISSIONS.map((permission) => {
    const values = {
      resource: permission.resource,
      action: permission.action,
      label: permission.label,
      category: permission.category,
      isSensitive: permission.isSensitive ?? false,
    };

    return prisma.permission.upsert({
      where: { key: permission.key },
      create: { key: permission.key, ...values },
      update: values,
    });
  });

  // One transaction so a partially-applied registry can never be observed.
  await prisma.$transaction(upserts);

  logger.info({ count: upserts.length }, "Seeded permissions");
}

try {
  await main();
} finally {
  await prisma.$disconnect();
}
