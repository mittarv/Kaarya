import type { Prisma } from "../../lib/prisma.js";

/** A payslip line Finance asked to repeat for a number of months. */
export type RecurringPlan = {
  kind: "earning" | "deduction";
  amount: number;
  totalMonths: number;
  /** YYYY-MM of the first payslip it belongs on. */
  startsFrom: string;
  stopped: boolean;
};

export type RecurringLineDue = { amount: number; instalment: number; instalments: number };

/**
 * This month's line for a plan, or null when none is due. `used` counts the
 * instalments already on other payslips that were not skipped. A leaver's final
 * settlement recovers every remaining deduction at once; earnings just stop.
 */
export const recurringLineDue = (
  plan: RecurringPlan,
  context: { period: string; used: number; finalSettlement: boolean },
): RecurringLineDue | null => {
  if (plan.stopped || context.period < plan.startsFrom) return null;
  const remaining = plan.totalMonths - context.used;
  if (remaining <= 0) return null;
  const instalments = context.finalSettlement && plan.kind === "deduction" ? remaining : 1;
  return {
    amount: Math.round(plan.amount * instalments * 100) / 100,
    instalment: context.used + 1,
    instalments,
  };
};

/**
 * Payslips outside this run whose instalments are already taken: earlier months that
 * were not skipped, plus later months' finalized or published ones, so a plan never
 * takes more than its months. Later drafts never count; they pick up an earlier
 * month's change when recalculated.
 */
export const instalmentsTakenOutside = (run: { periodYear: number; periodMonth: number }) =>
  ({
    OR: [
      {
        status: { not: "skipped" },
        run: {
          OR: [
            { periodYear: { lt: run.periodYear } },
            { periodYear: run.periodYear, periodMonth: { lt: run.periodMonth } },
          ],
        },
      },
      {
        status: { in: ["finalized", "published"] },
        run: {
          OR: [
            { periodYear: { gt: run.periodYear } },
            { periodYear: run.periodYear, periodMonth: { gt: run.periodMonth } },
          ],
        },
      },
    ],
  }) satisfies Prisma.PayslipWhereInput;

export const recurringProgress = (line: {
  instalment: number;
  instalments: number;
  totalMonths: number;
}) => {
  const last = line.instalment + line.instalments - 1;
  return `${last > line.instalment ? `${line.instalment}–${last}` : line.instalment} of ${line.totalMonths}`;
};
