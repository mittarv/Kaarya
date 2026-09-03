import { prisma } from "./prisma.js";

export type AccessStructureJobRole = {
  id: string;
  name: string;
};

export type AccessStructureDepartment = {
  id: string;
  name: string;
  jobRoles: AccessStructureJobRole[];
};

export type AccessStructureRecommendation = {
  permission: string;
  label: string;
  reason: string;
};

export type AccessStructureContext = {
  departments: AccessStructureDepartment[];
  totals: {
    departments: number;
    jobRoles: number;
  };
  recommendations: AccessStructureRecommendation[];
};

export const loadAccessStructureContext = async (
  organizationId: string,
): Promise<AccessStructureContext> => {
  const [departments, jobRoles] = await Promise.all([
    prisma.department.findMany({
      where: { organizationId },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.designation.findMany({
      where: { organizationId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, departmentId: true, jobPositionId: true },
    }),
  ]);

  const rolesByDepartment = new Map<string, AccessStructureJobRole[]>();
  for (const role of jobRoles) {
    const entry = { id: role.id, name: role.name };
    // Map directly to department. If it has a position but no department,
    // we would ideally map it through the position's department, but in our
    // refactor, we migrate roles to have departmentId directly.
    const deptId = role.departmentId;
    if (deptId) {
      const rows = rolesByDepartment.get(deptId) ?? [];
      rows.push(entry);
      rolesByDepartment.set(deptId, rows);
    }
  }

  const recommendations: AccessStructureRecommendation[] = [
    {
      permission: "people.read",
      label: "People · View",
      reason: "See the directory and assign job titles when inviting or editing profiles.",
    },
    {
      permission: "structure.view",
      label: "Structure · View",
      reason: "Open departments and job titles under Structure (read-only).",
    },
  ];

  if (jobRoles.length > 0) {
    recommendations.push({
      permission: "structure.manage",
      label: "Structure · Edit",
      reason: "Create or change departments and job titles under Structure.",
    });
  }

  return {
    departments: departments.map((department) => ({
      id: department.id,
      name: department.name,
      jobRoles: rolesByDepartment.get(department.id) ?? [],
    })),
    totals: {
      departments: departments.length,
      jobRoles: jobRoles.length,
    },
    recommendations,
  };
};
