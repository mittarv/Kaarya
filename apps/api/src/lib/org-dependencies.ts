import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

export const countDepartmentDependencies = async (
  db: Db,
  organizationId: string,
  departmentId: string,
) => {
  const [employees, jobRoles, jobPositions] = await Promise.all([
    db.membership.count({
      where: { organizationId, departmentId, employmentStatus: { not: "exited" } },
    }),
    db.designation.count({ where: { organizationId, departmentId } }),
    db.jobPosition.count({ where: { organizationId, departmentId } }),
  ]);
  return {
    employees,
    jobRoles,
    jobPositions,
    total: employees + jobRoles + jobPositions,
  };
};

export const countJobPositionDependencies = async (
  db: Db,
  organizationId: string,
  jobPositionId: string,
) => {
  const [jobRoles, employees] = await Promise.all([
    db.designation.count({ where: { organizationId, jobPositionId } }),
    db.membership.count({
      where: { organizationId, jobPositionId, employmentStatus: { not: "exited" } },
    }),
  ]);
  return {
    jobRoles,
    employees,
    total: jobRoles + employees,
  };
};

export const countJobRoleDependencies = async (
  db: Db,
  organizationId: string,
  designationId: string,
) => {
  const employees = await db.membership.count({
    where: { organizationId, designationId, employmentStatus: { not: "exited" } },
  });
  return {
    employees,
    total: employees,
  };
};
