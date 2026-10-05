import { prisma } from "../../lib/prisma.js";

export const DEFAULT_EMPLOYEE_TYPES = [
  { name: "Full-time", code: "FT", description: "Regular full-time employee", isDefault: true },
  { name: "Part-time", code: "PT", description: "Part-time employee", isDefault: false },
  { name: "Contract", code: "CT", description: "Contractor or consultant", isDefault: false },
  { name: "Intern", code: "IN", description: "Intern or trainee", isDefault: false },
] as const;

/**
 * Ensures default employee types exist for an organization if none have been created yet.
 * Also cleans up any legacy "User" or "Employee" types so they never appear.
 */
export const ensureDefaultEmployeeTypes = async (organizationId: string) => {
  // Purge legacy "User" and "Employee" employment types so they never appear
  await prisma.employeeType.deleteMany({
    where: {
      organizationId,
      name: { in: ["User", "user", "Employee", "employee"] },
    },
  });

  // Re-map any legacy membership employmentType values of "User" or "Employee" to "Full-time"
  await prisma.membership.updateMany({
    where: {
      organizationId,
      employmentType: { in: ["User", "user", "Employee", "employee"] },
    },
    data: {
      employmentType: "Full-time",
    },
  });

  const count = await prisma.employeeType.count({ where: { organizationId } });
  if (count === 0) {
    await prisma.employeeType.createMany({
      data: DEFAULT_EMPLOYEE_TYPES.map((type) => ({
        organizationId,
        name: type.name,
        code: type.code,
        description: type.description,
        isDefault: type.isDefault,
      })),
      skipDuplicates: true,
    });
  }
};
