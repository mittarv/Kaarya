import { HRMS_MODULES } from "../registry.js";
import type { Prisma } from "../../lib/prisma.js";

/** Ensure every default-enabled catalog module exists for the org (e.g. newly shipped payroll). */
export const ensureOrgModules = async (
  db: Pick<Prisma.TransactionClient, "organizationModule">,
  organizationId: string,
) => {
  const existing = await db.organizationModule.findMany({
    where: { organizationId },
    select: { moduleId: true, enabled: true },
  });
  const have = new Set(existing.map((row) => row.moduleId));
  const existingMap = new Map(existing.map((row) => [row.moduleId, row.enabled]));

  const missing = HRMS_MODULES.filter(
    (module) => (module.core || module.defaultEnabled) && !have.has(module.id),
  );
  if (!missing.length) return;
  // Concurrent workspace loads can race on the same missing modules.
  await db.organizationModule.createMany({
    data: missing.map((module) => {
      let enabled = true;
      if (module.id === "time_leave") {
        if (
          (existingMap.has("leave") && !existingMap.get("leave")) ||
          (existingMap.has("attendance") && !existingMap.get("attendance"))
        ) {
          enabled = false;
        }
      }
      return {
        organizationId,
        moduleId: module.id,
        enabled,
        employeeAccess: module.employeeDefault,
      };
    }),
    skipDuplicates: true,
  });
};
