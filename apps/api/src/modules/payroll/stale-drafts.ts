import { toDate, todayInTimeZone } from "../../lib/date-only.js";
import type { Prisma } from "../../lib/prisma.js";
import { COMPENSATION_TIMELINE_STATUSES, decimalToNumber } from "./payroll.helpers.js";
import { periodLabel } from "./payroll-run.rules.js";
import { calculateRun, type PreviewRow } from "./payroll-run.service.js";
import { payrollPeriod } from "./payslip-calc.js";

export type StaleDraft = { payslipId: string; name: string; reasons: string[] };

type Amount = { toString(): string } | number | null;
/** Two decimals, as stored, so a rounding tail never counts as a change. */
const cents = (value: Amount) => Math.round((decimalToNumber(value) ?? 0) * 100);
const itemKeys = (items: Array<{ section: string; label: string; amount: Amount }>) =>
  items
    .map((item) => `${item.section}|${item.label}|${cents(item.amount)}`)
    .sort()
    .join("\n");

/**
 * Drafts whose pay would change if they were recalculated now, and why. It runs the real
 * calculation without saving, so it can never disagree with Recalculate.
 */
export const findStaleDrafts = async (
  tx: Prisma.TransactionClient,
  run: Parameters<typeof calculateRun>[1],
  actorUserId: string,
): Promise<StaleDraft[]> => {
  const drafts = await tx.payslip.findMany({
    where: { runId: run.id, status: "draft" },
    select: {
      id: true,
      membershipId: true,
      employee: true,
      calculatedAt: true,
      currency: true,
      paidDays: true,
      unpaidLeaveDays: true,
      reimbursementTotal: true,
      netPay: true,
    },
  });
  if (drafts.length === 0) return [];
  const membershipIds = drafts.map((row) => row.membershipId);
  const period = payrollPeriod(run.periodYear, run.periodMonth);
  const preview: PreviewRow[] = [];
  await calculateRun(tx, run, { actorUserId, membershipIds, preview });

  const [items, salaries, leaves, org] = await Promise.all([
    tx.payslipItem.findMany({
      where: { payslipId: { in: drafts.map((row) => row.id) } },
      select: { payslipId: true, section: true, label: true, amount: true },
    }),
    tx.employeeCompensation.findMany({
      where: {
        entityId: run.entityId,
        membershipId: { in: membershipIds },
        status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
        effectiveFrom: { lte: toDate(period.end) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(period.start) } }],
      },
      select: { membershipId: true, createdAt: true },
    }),
    // Any status: a cancelled request changes pay as much as an approved one.
    tx.leaveRequest.findMany({
      where: {
        organizationId: run.entityId,
        membershipId: { in: membershipIds },
        leaveType: { paid: false },
        startDate: { lte: toDate(period.end) },
        endDate: { gte: toDate(period.start) },
      },
      select: { membershipId: true, updatedAt: true },
    }),
    tx.organization.findUniqueOrThrow({ where: { id: run.entityId }, select: { timezone: true } }),
  ]);
  const previewBySlip = new Map(preview.map((row) => [row.payslipId, row]));

  /** " on 23 Dec" for the latest of these dates after the draft was calculated. */
  const changedOn = (dates: Date[], calculatedAt: Date) => {
    const latest = Math.max(...dates.map(Number).filter((time) => time > Number(calculatedAt)));
    if (!Number.isFinite(latest)) return null;
    const zone = org.timezone?.trim() || "Asia/Kolkata";
    const [year, month, day] = todayInTimeZone(zone, new Date(latest)).split("-").map(Number);
    return ` on ${day} ${periodLabel(year!, month!).slice(0, 3)}`;
  };

  return drafts
    .flatMap((draft) => {
      const next = previewBySlip.get(draft.id);
      const leaveChanged =
        next && cents(draft.unpaidLeaveDays) !== cents(next.values.unpaidLeaveDays);
      const claimsChanged =
        next && cents(draft.reimbursementTotal) !== cents(next.values.reimbursementTotal);
      const same =
        next &&
        !leaveChanged &&
        !claimsChanged &&
        draft.currency === next.values.currency &&
        cents(draft.paidDays) === cents(next.values.paidDays) &&
        cents(draft.netPay) === cents(next.values.netPay) &&
        itemKeys(items.filter((item) => item.payslipId === draft.id)) === itemKeys(next.items);
      if (same) return [];
      const mine = <T extends { membershipId: string }>(rows: T[]) =>
        rows.filter((row) => row.membershipId === draft.membershipId);
      const salaryOn = changedOn(
        mine(salaries).map((row) => row.createdAt),
        draft.calculatedAt,
      );
      const leaveOn = changedOn(
        mine(leaves).map((row) => row.updatedAt),
        draft.calculatedAt,
      );
      const reasons = [
        ...(salaryOn ? [`Salary changed${salaryOn}`] : []),
        ...(leaveChanged ? [`Unpaid leave changed${leaveOn ?? ""}`] : []),
        ...(claimsChanged ? ["Reimbursements changed"] : []),
      ];
      return [
        {
          payslipId: draft.id,
          name: (draft.employee as { name?: string } | null)?.name ?? "Employee",
          reasons: reasons.length > 0 ? reasons : ["Pay details changed"],
        },
      ];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
};
