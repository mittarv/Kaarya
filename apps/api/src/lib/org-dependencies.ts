import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

export const countDepartmentDependencies = async (
  db: Db,
  organizationId: string,
  departmentId: string,
) => {
  const [employees, jobRoles, jobPositions] = await Promise.all([
    db.membership.count({ where: { organizationId, departmentId } }),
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
  const jobRoles = await db.designation.count({ where: { organizationId, jobPositionId } });
  return {
    jobRoles,
    employees: 0,
    total: jobRoles,
  };
};

export const countJobRoleDependencies = async (
  db: Db,
  organizationId: string,
  designationId: string,
) => {
  const employees = await db.membership.count({ where: { organizationId, designationId } });
  return {
    employees,
    total: employees,
  };
};
