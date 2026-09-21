import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

export const countDepartmentDependencies = async (
  db: Db,
  organizationId: string,
  departmentId: string,
) => {
  const [employees, jobRoles] = await Promise.all([
    db.membership.count({
      where: { organizationId, departmentId, employmentStatus: { not: "exited" } },
    }),
    db.designation.count({ where: { organizationId, departmentId, deletedAt: null } }),
  ]);
  return {
    employees,
    jobRoles,
    total: employees + jobRoles,
  };
};

/**
 * Dependencies of a job title. Only `employees` blocks removal: exited staff and
 * permission mappings are reported for the message but survive the soft delete,
 * which is the whole reason removal is a soft delete.
 */
export const countJobRoleDependencies = async (
  db: Db,
  organizationId: string,
  designationId: string,
) => {
  const [employees, historicalEmployees, permissionMappings] = await Promise.all([
    db.membership.count({
      where: { organizationId, designationId, employmentStatus: { not: "exited" } },
    }),
    db.membership.count({
      where: { organizationId, designationId, employmentStatus: "exited" },
    }),
    db.designationPermission.count({ where: { designationId } }),
  ]);
  return {
    employees,
    historicalEmployees,
    permissionMappings,
    total: employees,
  };
};
