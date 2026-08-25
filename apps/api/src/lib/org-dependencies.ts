import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

export const countDepartmentDependencies = async (
  db: Db,
  organizationId: string,
  departmentId: string,
) => {
  const [employees, jobRoles] = await Promise.all([
    db.membership.count({ where: { organizationId, departmentId } }),
    db.designation.count({ where: { organizationId, departmentId } }),
  ]);
  return {
    employees,
    jobRoles,
    total: employees + jobRoles,
  };
};
