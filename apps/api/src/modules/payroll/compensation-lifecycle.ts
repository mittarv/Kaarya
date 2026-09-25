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
    // Earliest due scheduled becomes current; later overlapping scheduled stay
    // until their date (handled on subsequent promote calls).
    const next = rows[0]!;
    const current = await tx.employeeCompensation.findFirst({
      where: { entityId, membershipId: memberId, status: "current" },
    });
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
    await tx.employeeCompensation.update({
      where: { id: next.id },
      data: { status: "current", effectiveTo: null },
    });
  }
};

/** Lock open compensation rows for a membership inside an assign transaction. */
export const lockOpenCompensations = async (
  tx: Prisma.TransactionClient,
  entityId: string,
  membershipId: string,
) => {
  await tx.$queryRawUnsafe(
    `SELECT id FROM hrms_ce_employee_compensations
     WHERE entityId = ? AND membershipId = ? AND status IN ('current', 'scheduled')
     FOR UPDATE`,
    entityId,
    membershipId,
  );
};
