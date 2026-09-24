import type { FilingFrequency } from "./statutory.constants.js";

export type FilingPeriod = {
  periodStart: Date;
  periodEnd: Date;
  dueDate: Date;
};

const utcDate = (year: number, monthIndex: number, day: number) =>
  new Date(Date.UTC(year, monthIndex, day));

const lastDayOfMonth = (year: number, monthIndex: number) =>
  new Date(Date.UTC(year, monthIndex + 1, 0));

/** Due date falls in the calendar month after `periodEnd`, on dueDay (1–28) or last day. */
export const dueDateAfterPeriod = (periodEnd: Date, dueDay: string): Date => {
  const year = periodEnd.getUTCFullYear();
  const month = periodEnd.getUTCMonth() + 1; // next month (0-based → +1 then use as index)
  const dueMonthIndex = month > 11 ? 0 : month;
  const dueYear = month > 11 ? year + 1 : year;
  if (dueDay.toLowerCase() === "last") {
    return lastDayOfMonth(dueYear, dueMonthIndex);
  }
  const day = Number.parseInt(dueDay, 10);
  const safe = Number.isFinite(day) ? Math.min(28, Math.max(1, day)) : 1;
  return utcDate(dueYear, dueMonthIndex, safe);
};

const monthlyPeriod = (year: number, monthIndex: number): FilingPeriod => {
  const periodStart = utcDate(year, monthIndex, 1);
  const periodEnd = lastDayOfMonth(year, monthIndex);
  return { periodStart, periodEnd, dueDate: dueDateAfterPeriod(periodEnd, "1") };
};

const quarterStartMonth = (monthIndex: number) => Math.floor(monthIndex / 3) * 3;

/**
 * Generate upcoming filing periods starting from the period that contains `from`.
 */
export const generateFilingPeriods = (input: {
  frequency: FilingFrequency;
  dueDay: string;
  from: Date;
  count: number;
}): FilingPeriod[] => {
  const periods: FilingPeriod[] = [];
  let year = input.from.getUTCFullYear();
  let monthIndex = input.from.getUTCMonth();

  if (input.frequency === "monthly") {
    for (let i = 0; i < input.count; i += 1) {
      const periodStart = utcDate(year, monthIndex, 1);
      const periodEnd = lastDayOfMonth(year, monthIndex);
      periods.push({
        periodStart,
        periodEnd,
        dueDate: dueDateAfterPeriod(periodEnd, input.dueDay),
      });
      monthIndex += 1;
      if (monthIndex > 11) {
        monthIndex = 0;
        year += 1;
      }
    }
    return periods;
  }

  if (input.frequency === "quarterly") {
    monthIndex = quarterStartMonth(monthIndex);
    for (let i = 0; i < input.count; i += 1) {
      const periodStart = utcDate(year, monthIndex, 1);
      const periodEnd = lastDayOfMonth(year, monthIndex + 2);
      periods.push({
        periodStart,
        periodEnd,
        dueDate: dueDateAfterPeriod(periodEnd, input.dueDay),
      });
      monthIndex += 3;
      if (monthIndex > 11) {
        monthIndex -= 12;
        year += 1;
      }
    }
    return periods;
  }

  // annual — calendar year
  for (let i = 0; i < input.count; i += 1) {
    const periodStart = utcDate(year, 0, 1);
    const periodEnd = utcDate(year, 11, 31);
    periods.push({
      periodStart,
      periodEnd,
      dueDate: dueDateAfterPeriod(periodEnd, input.dueDay),
    });
    year += 1;
  }
  return periods;
};

export const defaultGenerateAhead = (frequency: FilingFrequency): number => {
  if (frequency === "monthly") return 12;
  if (frequency === "quarterly") return 4;
  return 2;
};

/** Unused helper retained for tests that assert monthly math. */
export const __testMonthlyPeriod = monthlyPeriod;
