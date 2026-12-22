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

export const recurringProgress = (line: {
  instalment: number;
  instalments: number;
  totalMonths: number;
}) => {
  const last = line.instalment + line.instalments - 1;
  return `${last > line.instalment ? `${line.instalment}–${last}` : line.instalment} of ${line.totalMonths}`;
};
