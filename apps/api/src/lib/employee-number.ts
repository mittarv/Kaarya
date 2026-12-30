import { HttpError } from "./http.js";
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

/** Gives the ID to this person for good. The unique index lets only one person own it. */
const reserve = async (
  tx: Prisma.TransactionClient,
  member: { id: string; organizationId: string },
  employeeNumber: string,
) => {
  const { id, organizationId } = member;
  await tx.$executeRaw`
    INSERT INTO hrms_ce_employee_number_history (id, organizationId, membershipId, employeeNumber)
    VALUES (UUID(), ${organizationId}, ${id}, ${employeeNumber})
    ON DUPLICATE KEY UPDATE membershipId = membershipId
  `;
  // A locking read: a plain one could miss an owner saved after this transaction began.
  const [owner] = await tx.$queryRaw<Array<{ membershipId: string }>>`
    SELECT membershipId FROM hrms_ce_employee_number_history
    WHERE organizationId = ${organizationId} AND employeeNumber = ${employeeNumber}
    FOR UPDATE
  `;
  if (owner?.membershipId !== id) throw new HttpError(409, EMPLOYEE_NUMBER_TAKEN_MESSAGE);
};

/**
 * The only way to set or clear an employee ID. The old and the new one both stay this person's,
 * whatever others change at the same moment; it fails with 409 when someone else owns the new one.
 */
export const setEmployeeNumber = async (
  tx: Prisma.TransactionClient,
  member: { id: string; organizationId: string },
  next: string | null,
) => {
  const [current] = await tx.$queryRaw<Array<{ employeeNumber: string | null }>>`
    SELECT employeeNumber FROM hrms_ce_memberships
    WHERE organizationId = ${member.organizationId} AND id = ${member.id}
    FOR UPDATE
  `;
  const old = current?.employeeNumber ?? null;
  if (old === next) return;
  // Always in the same order, so two people swapping IDs cannot wait on each other.
  const numbers = [old, next].filter((value): value is string => Boolean(value));
  for (const number of numbers.toSorted()) await reserve(tx, member, number);
  await tx.membership.update({ where: { id: member.id }, data: { employeeNumber: next } });
};
