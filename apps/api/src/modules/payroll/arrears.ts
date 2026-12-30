import { isProfessionalTaxLabel } from "./professional-tax.js";
import { roundMoney } from "./calculation-engine.js";
import { formatPayrollNumber } from "./money-display.js";
import {
  calculatePayslip,
  payrollPeriod,
  type CompensationSlice,
  type EmploymentStintInput,
} from "./payslip-calc.js";
import { periodKey, periodLabel } from "./payroll-run.rules.js";

/**
 * Arrears after a backdated salary change. A finalized or published month is affected
 * when a salary version created after it was finalized covers any of its days. The
 * month is recalculated with today's versions and the unpaid leave it was paid
 * with, and the difference in monthly structure pay, less arrears already paid
 * for it, is what is still owed.
 * Periodic components are left out: their buckets reach further back than the
 * versions loaded for a run, and they are paid out separately anyway.
 */

export type ArrearsVersion = CompensationSlice & { createdAt: Date };

export type SettledMonth = {
  year: number;
  month: number;
  currency: string;
  /** When its pay was fixed: a salary changed after that is not in the payslip. */
  settledAt: Date | null;
  manualLopDays: number;
  /** Unpaid leave the month was paid with. Null for payslips from before it was kept. */
  unpaidLeave: ReadonlyMap<string, number> | null;
  /** Monthly structure earnings less deductions, as paid, without the lines in `lineAmounts`. */
  paidMonthlyNet: number;
  /** Components switched off in that month, so arrears do not pay them. */
  excludedComponentIds?: ReadonlySet<string> | null;
  /** Amounts typed for that month. They stay as paid, so arrears never compare them. */
  lineAmounts?: ReadonlyMap<string, number>;
};

/** Reads a payslip's stored unpaid leave by day; anything unreadable counts as not stored. */
export const storedUnpaidLeave = (value: unknown): ReadonlyMap<string, number> | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const days = new Map<string, number>();
  for (const [date, amount] of Object.entries(value)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && typeof amount === "number" && amount > 0) {
      days.set(date, amount);
    }
  }
  return days;
};

export type ArrearsLine = {
  /** YYYY-MM of the month being corrected. */
  key: string;
  label: string;
  currency: string;
  /** Positive is owed to the employee; negative is an overpayment to recover. */
  amount: number;
};

/**
 * Professional Tax is a flat amount for the month, so a later raise never corrects it.
 * Typed lines are skipped on both sides: a later salary may not have them at all.
 */
export const monthlyStructureNet = (
  items: Array<{
    componentId: string | null;
    section: string;
    label: string;
    amount: number | { toString(): string };
  }>,
  typed?: ReadonlyMap<string, number>,
) =>
  roundMoney(
    items.reduce((total, item) => {
      if (item.componentId && typed?.has(item.componentId)) return total;
      const amount = Number(item.amount.toString());
      if (item.section === "earning") return total + amount;
      if (item.section === "deduction" && !isProfessionalTaxLabel(item.label))
        return total - amount;
      return total;
    }, 0),
  );

export const arrearsDue = (input: {
  fiscalYearStartMonth: number;
  joinedOn: string | null;
  lastWorkingDay: string | null;
  earlierStints?: EmploymentStintInput[];
  versions: ArrearsVersion[];
  /** Current unpaid leave, used only for months paid before leave was stored. */
  unpaidLeave: ReadonlyMap<string, number>;
  settled: SettledMonth[];
  /** YYYY-MM → arrears already paid or queued on other payslips (signed). */
  alreadyPaid: ReadonlyMap<string, number>;
}): ArrearsLine[] => {
  const lines: ArrearsLine[] = [];
  const sorted = [...input.settled].sort((a, b) => a.year - b.year || a.month - b.month);
  for (const month of sorted) {
    if (!month.settledAt) continue;
    const period = payrollPeriod(month.year, month.month);
    const revisedLater = input.versions.some(
      (version) =>
        version.createdAt.getTime() > month.settledAt!.getTime() &&
        version.effectiveFrom <= period.end &&
        (!version.effectiveTo || version.effectiveTo >= period.start),
    );
    if (!revisedLater) continue;
    const recalculated = calculatePayslip({
      year: month.year,
      month: month.month,
      fiscalYearStartMonth: input.fiscalYearStartMonth,
      joinedOn: input.joinedOn,
      lastWorkingDay: input.lastWorkingDay,
      earlierStints: input.earlierStints,
      slices: input.versions,
      unpaidLeave: month.unpaidLeave ?? input.unpaidLeave,
      manualLopDays: month.manualLopDays,
      excludedComponentIds: month.excludedComponentIds ?? undefined,
      lineAmounts: month.lineAmounts,
      adjustments: [],
      reimbursements: [],
    });
    if (!recalculated.ok || recalculated.currency !== month.currency) continue;
    const owed = monthlyStructureNet(
      recalculated.items.filter(
        (item) => item.source === "structure" && item.payFrequency === "monthly",
      ),
      month.lineAmounts,
    );
    const key = periodKey(month.year, month.month);
    const amount = roundMoney(owed - month.paidMonthlyNet - (input.alreadyPaid.get(key) ?? 0));
    if (Math.abs(amount) < 0.01) continue;
    lines.push({
      key,
      label: periodLabel(month.year, month.month),
      currency: month.currency,
      amount,
    });
  }
  return lines;
};

/** Tells whoever assigned a backdated salary which finalized months it changes. */
export const arrearsWarning = (lines: ArrearsLine[]) => {
  const totals = new Map<string, number>();
  for (const line of lines) {
    totals.set(line.currency, roundMoney((totals.get(line.currency) ?? 0) + line.amount));
  }
  const amounts = [...totals]
    .map(([currency, amount]) => `${currency} ${formatPayrollNumber(amount, currency)}`)
    .join(" and ");
  return {
    code: "arrears_due",
    message: `This salary changes pay for months already finalized (${lines
      .map((line) => line.label)
      .join(
        ", ",
      )}). The next draft payroll adds arrears of about ${amounts}, which you can edit before finalizing.`,
    months: lines.map((line) => ({
      month: line.key,
      label: line.label,
      currency: line.currency,
      amount: line.amount,
    })),
  };
};
