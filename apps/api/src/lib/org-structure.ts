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
    jobPositionId?: string | null;
    designationId?: string | null;
    salaryGradeId?: string | null;
  },
) => {
  const departmentId = normalizeOptionalId(ids.departmentId);
  const jobPositionId = normalizeOptionalId(ids.jobPositionId);
  const designationId = normalizeOptionalId(ids.designationId);
  const salaryGradeId = normalizeOptionalId(ids.salaryGradeId);
  const [department, jobPosition, designation, salaryGrade] = await Promise.all([
    departmentId ? db.department.findFirst({ where: { id: departmentId, organizationId } }) : null,
    jobPositionId
      ? db.jobPosition.findFirst({ where: { id: jobPositionId, organizationId } })
      : null,
    designationId
      ? db.designation.findFirst({ where: { id: designationId, organizationId } })
      : null,
    salaryGradeId
      ? db.salaryGrade.findFirst({ where: { id: salaryGradeId, organizationId } })
      : null,
  ]);
  if (departmentId && !department) {
    return { ok: false as const, message: "That department is not in this organization." };
  }
  if (jobPositionId && !jobPosition) {
    return { ok: false as const, message: "That job position is not in this organization." };
  }
  if (jobPosition?.departmentId && departmentId && jobPosition.departmentId !== departmentId) {
    return {
      ok: false as const,
      message: "That job position does not belong to the selected department.",
    };
  }
  if (designationId && !designation) {
    return { ok: false as const, message: "That job role is not in this organization." };
  }
  if (designation?.departmentId && departmentId && designation.departmentId !== departmentId) {
    return {
      ok: false as const,
      message: "That job role does not belong to the selected department.",
    };
  }
  if (designation?.jobPositionId && jobPositionId && designation.jobPositionId !== jobPositionId) {
    return {
      ok: false as const,
      message: "That job role does not belong to the selected job position.",
    };
  }
  if (salaryGradeId && !salaryGrade) {
    return { ok: false as const, message: "That salary level is not in this organization." };
  }
  const resolvedDepartmentId =
    departmentId ?? jobPosition?.departmentId ?? designation?.departmentId ?? null;
  const resolvedJobPositionId = jobPositionId ?? designation?.jobPositionId ?? null;
  return {
    ok: true as const,
    departmentId: resolvedDepartmentId,
    jobPositionId: resolvedJobPositionId,
    designationId,
    salaryGradeId,
  };
};
