import type { Prisma, prisma } from "./prisma.js";

type Db = Prisma.TransactionClient | typeof prisma;

export const EMPLOYEE_NUMBER_TAKEN_MESSAGE = "That employee ID was already used in this entity.";

/** Whether someone else in the entity has this employee ID now, or had it before. */
export const employeeNumberTaken = async (
  db: Db,
  organizationId: string,
  employeeNumber: string,
  membershipId: string | null,
) => {
  const where = { organizationId, employeeNumber };
  const [holder, earlier] = await Promise.all([
    db.membership.findFirst({
      where: { ...where, ...(membershipId ? { id: { not: membershipId } } : {}) },
      select: { id: true },
    }),
    db.employeeNumberHistory.findFirst({
      where: { ...where, ...(membershipId ? { membershipId: { not: membershipId } } : {}) },
      select: { id: true },
    }),
  ]);
  return Boolean(holder || earlier);
};

/**
 * Call wherever an employee ID is replaced, in the same transaction. The old ID is read again
 * under a lock: someone else may have changed it since the caller loaded the person.
 */
export const keepOldEmployeeNumber = async (
  tx: Prisma.TransactionClient,
  member: { id: string; organizationId: string },
  next: string | null,
) => {
  const { organizationId } = member;
  const [current] = await tx.$queryRaw<Array<{ employeeNumber: string | null }>>`
    SELECT employeeNumber FROM hrms_ce_memberships
    WHERE organizationId = ${organizationId} AND id = ${member.id}
    FOR UPDATE
  `;
  const employeeNumber = current?.employeeNumber;
  if (!employeeNumber || employeeNumber === next) return;
  await tx.employeeNumberHistory.upsert({
    where: { organizationId_employeeNumber: { organizationId, employeeNumber } },
    create: { organizationId, employeeNumber, membershipId: member.id },
    update: {},
  });
};
