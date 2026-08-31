import { prisma } from "./prisma.js";

export type AccessStructureJobRole = {
  id: string;
  name: string;
};

export type AccessStructurePosition = {
  id: string;
  name: string;
  jobRoles: AccessStructureJobRole[];
};

export type AccessStructureDepartment = {
  id: string;
  name: string;
  positions: AccessStructurePosition[];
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
    positions: number;
    jobRoles: number;
  };
  recommendations: AccessStructureRecommendation[];
};

export const loadAccessStructureContext = async (
  organizationId: string,
): Promise<AccessStructureContext> => {
  const [departments, positions, jobRoles] = await Promise.all([
    prisma.department.findMany({
      where: { organizationId },
      orderBy: { name: "asc" },
      select: { id: true, name: true },
    }),
    prisma.jobPosition.findMany({
      where: { organizationId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, departmentId: true },
    }),
    prisma.designation.findMany({
      where: { organizationId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, departmentId: true, jobPositionId: true },
    }),
  ]);

  const rolesByPosition = new Map<string, AccessStructureJobRole[]>();
  const rolesByDepartment = new Map<string, AccessStructureJobRole[]>();
  for (const role of jobRoles) {
    const entry = { id: role.id, name: role.name };
    if (role.jobPositionId) {
      const rows = rolesByPosition.get(role.jobPositionId) ?? [];
      rows.push(entry);
      rolesByPosition.set(role.jobPositionId, rows);
    } else if (role.departmentId) {
      const rows = rolesByDepartment.get(role.departmentId) ?? [];
      rows.push(entry);
      rolesByDepartment.set(role.departmentId, rows);
    }
  }

  const recommendations: AccessStructureRecommendation[] = [
    {
      permission: "people.read",
      label: "People · View",
      reason: "See the directory and assign job roles when inviting or editing profiles.",
    },
    {
      permission: "structure.view",
      label: "Structure · View",
      reason: "Open departments, job positions, and job roles under Structure (read-only).",
    },
  ];
  if (positions.length > 0 || jobRoles.length > 0) {
    recommendations.push({
      permission: "structure.manage",
      label: "Structure · Edit",
      reason: "Create or change departments, job positions, and job roles under Structure.",
    });
  }

  return {
    departments: departments.map((department) => ({
      id: department.id,
      name: department.name,
      positions: positions
        .filter((position) => position.departmentId === department.id)
        .map((position) => ({
          id: position.id,
          name: position.name,
          jobRoles: rolesByPosition.get(position.id) ?? [],
        })),
      jobRoles: rolesByDepartment.get(department.id) ?? [],
    })),
    totals: {
      departments: departments.length,
      positions: positions.length,
      jobRoles: jobRoles.length,
    },
    recommendations,
  };
};
