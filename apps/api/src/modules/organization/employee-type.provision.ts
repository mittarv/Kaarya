import { prisma } from "../../lib/prisma.js";

export const DEFAULT_EMPLOYEE_TYPES = [
  { name: "User", code: "USER", description: "Standard user account", isDefault: true },
  { name: "Full-time", code: "FT", description: "Regular full-time employee", isDefault: false },
  { name: "Part-time", code: "PT", description: "Part-time employee", isDefault: false },
  { name: "Contract", code: "CT", description: "Contractor or consultant", isDefault: false },
  { name: "Intern", code: "IN", description: "Intern or trainee", isDefault: false },
] as const;

/**
 * Ensures default employee types exist for an organization if none have been created yet.
 */
export const ensureDefaultEmployeeTypes = async (organizationId: string) => {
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
