import type { Prisma } from "./prisma.js";

/**
 * Permanently remove an entity. Clears Restrict FK blockers first so cascade can
 * finish; a plain `organization.delete` fails once job titles, leave, or exits exist,
 * which made recreate-with-same-email look like old tenant data came back.
 */
export const purgeOrganization = async (tx: Prisma.TransactionClient, organizationId: string) => {
  await tx.membership.updateMany({
    where: { organizationId },
    data: {
      designationId: null,
      departmentId: null,
      reportsToMembershipId: null,
      salaryGradeId: null,
    },
  });

  await tx.department.updateMany({
    where: { organizationId },
    data: { headMembershipId: null },
  });

  await tx.exitCase.deleteMany({ where: { organizationId } });
  await tx.leaveRequest.deleteMany({ where: { organizationId } });
  await tx.leaveBalanceLedger.deleteMany({ where: { organizationId } });
  await tx.compOffRequest.deleteMany({ where: { organizationId } });
  await tx.compOffCredit.deleteMany({ where: { organizationId } });

  const designationIds = (
    await tx.designation.findMany({
      where: { organizationId },
      select: { id: true },
    })
  ).map((row) => row.id);
  if (designationIds.length) {
    await tx.designationPermission.deleteMany({
      where: { designationId: { in: designationIds } },
    });
  }
  await tx.designation.deleteMany({ where: { organizationId } });

  await tx.organization.delete({ where: { id: organizationId } });
};
