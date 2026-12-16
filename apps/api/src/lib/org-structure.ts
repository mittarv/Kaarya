import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

const normalizeOptionalId = (value: string | null | undefined) => {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || value.trim() === "") {
    return null;
  }
  return value;
};

export const resolveOrgStructureIds = async (
  db: Db,
  organizationId: string,
  ids: {
    departmentId?: string | null;
    designationId?: string | null;
    salaryGradeId?: string | null;
  },
  /** Values the record already holds: these may stay even if since deactivated, so an
   * unrelated save is not blocked. Only a newly picked title or department must be active. */
  current: { departmentId?: string | null; designationId?: string | null } = {},
) => {
  const departmentId = normalizeOptionalId(ids.departmentId);
  const designationId = normalizeOptionalId(ids.designationId);
  const salaryGradeId = normalizeOptionalId(ids.salaryGradeId);
  const [department, designation, salaryGrade] = await Promise.all([
    departmentId ? db.department.findFirst({ where: { id: departmentId, organizationId } }) : null,
    designationId
      ? db.designation.findFirst({ where: { id: designationId, organizationId, deletedAt: null } })
      : null,
    salaryGradeId
      ? db.salaryGrade.findFirst({ where: { id: salaryGradeId, organizationId } })
      : null,
  ]);
  if (departmentId && !department) {
    return { ok: false as const, message: "That department is not in this entity." };
  }
  if (designationId && !designation) {
    return { ok: false as const, message: "That job title is not in this entity." };
  }
  if (designation && !designation.isActive && designation.id !== current.designationId) {
    return {
      ok: false as const,
      message: "That job title is inactive, so it cannot be assigned.",
    };
  }
  if (designation?.departmentId && departmentId && designation.departmentId !== departmentId) {
    return {
      ok: false as const,
      message: "That job title does not belong to the selected department.",
    };
  }
  const resolvedDepartmentId = departmentId ?? designation?.departmentId ?? null;
  const resolvedDepartment =
    resolvedDepartmentId && resolvedDepartmentId !== departmentId
      ? await db.department.findFirst({ where: { id: resolvedDepartmentId, organizationId } })
      : department;
  if (
    resolvedDepartment &&
    resolvedDepartment.status !== "active" &&
    resolvedDepartment.id !== current.departmentId
  ) {
    return {
      ok: false as const,
      message: "That department is inactive, so it cannot be assigned.",
    };
  }
  if (salaryGradeId && !salaryGrade) {
    return { ok: false as const, message: "That salary level is not in this entity." };
  }
  if (salaryGrade && "status" in salaryGrade && salaryGrade.status !== "active") {
    return {
      ok: false as const,
      message: "That job level is inactive, so it cannot be assigned.",
    };
  }
  return {
    ok: true as const,
    departmentId: resolvedDepartmentId,
    designationId,
    salaryGradeId,
  };
};
