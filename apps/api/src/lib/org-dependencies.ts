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
  _db: Db,
  _organizationId: string,
  _jobPositionId: string,
) => {
  // Job roles attach to positions in HRMS-9. Until then a position has no children.
  return {
    jobRoles: 0,
    employees: 0,
    total: 0,
  };
};
