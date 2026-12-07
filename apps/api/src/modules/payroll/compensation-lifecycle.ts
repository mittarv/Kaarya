import type { Prisma } from "../../lib/prisma.js";
import { addDays, parseDateOnly } from "./payroll.helpers.js";

type Tx = Pick<Prisma.TransactionClient, "employeeCompensation">;

/**
 * Promote due `scheduled` compensation versions to `current` for a membership
 * (or all memberships in an entity when membershipId is omitted).
 * Safe to call on read paths; no-op when nothing is due.
 */
export const promoteDueCompensations = async (
  tx: Tx,
  entityId: string,
  membershipId?: string,
  today: Date = parseDateOnly(new Date().toISOString().slice(0, 10))!,
) => {
  const due = await tx.employeeCompensation.findMany({
    where: {
      entityId,
      ...(membershipId ? { membershipId } : {}),
      status: "scheduled",
      effectiveFrom: { lte: today },
    },
    orderBy: [{ membershipId: "asc" }, { effectiveFrom: "asc" }],
  });
  if (!due.length) return;

  const byMember = new Map<string, typeof due>();
  for (const row of due) {
    const list = byMember.get(row.membershipId) ?? [];
    list.push(row);
    byMember.set(row.membershipId, list);
  }

  for (const [memberId, rows] of byMember) {
    // Every due version takes its turn as current in date order, so a payroll run
    // never sees two of them open at once. A version keeps the end date it was
    // given when a later one was scheduled behind it.
    let current = await tx.employeeCompensation.findFirst({
      where: { entityId, membershipId: memberId, status: "current" },
    });
    for (const next of rows) {
      if (current) {
        const closeTo = addDays(next.effectiveFrom, -1);
        await tx.employeeCompensation.update({
          where: { id: current.id },
          data: {
            status: "historical",
            effectiveTo:
              current.effectiveTo && current.effectiveTo.getTime() < closeTo.getTime()
                ? current.effectiveTo
                : closeTo,
          },
        });
      }
      current = await tx.employeeCompensation.update({
        where: { id: next.id },
        data: { status: "current" },
      });
    }
  }
};

/** Serialize salary changes even when the employee has no compensation rows yet. */
export const lockCompensationTimeline = async (
  tx: Prisma.TransactionClient,
  entityId: string,
  membershipId: string,
) => {
  await tx.$queryRawUnsafe(
    `SELECT id FROM hrms_ce_memberships WHERE organizationId = ? AND id = ? FOR UPDATE`,
    entityId,
    membershipId,
  );
  await tx.$queryRawUnsafe(
    `SELECT id FROM hrms_ce_employee_compensations
     WHERE entityId = ? AND membershipId = ? AND status IN ('current', 'scheduled', 'historical')
     FOR UPDATE`,
    entityId,
    membershipId,
  );
};
