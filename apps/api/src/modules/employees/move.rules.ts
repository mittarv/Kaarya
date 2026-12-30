import { normalizeCustomValue } from "../../lib/custom-field-placement.js";

const DAY_MS = 86_400_000;

export const dayBefore = (isoDate: string) =>
  new Date(Date.parse(`${isoDate}T00:00:00.000Z`) - DAY_MS).toISOString().slice(0, 10);

export type LeaveRange = {
  startDate: string;
  endDate: string;
  startHalfDay: string | null;
  endHalfDay: string | null;
};

/** The parts of an approved leave on each side of the move, or null when none of it moves. */
export const splitLeave = (
  leave: LeaveRange,
  effectiveOn: string,
): { stays: LeaveRange | null; moves: LeaveRange } | null => {
  if (leave.endDate < effectiveOn) return null;
  if (leave.startDate >= effectiveOn) return { stays: null, moves: leave };
  return {
    stays: { ...leave, endDate: dayBefore(effectiveOn), endHalfDay: null },
    moves: { ...leave, startDate: effectiveOn, startHalfDay: null },
  };
};

export const moveDateProblem = (input: {
  effectiveOn: string;
  /** First day of the current stint in the entity they are leaving. */
  stintStart: string | null;
  /** Set when they worked in the new entity before. */
  lastDayInDestination: string | null;
}) => {
  if (input.stintStart && input.effectiveOn <= input.stintStart) {
    return `The first day in the new entity must be after their first day here (${input.stintStart}).`;
  }
  if (input.lastDayInDestination && input.effectiveOn <= input.lastDayInDestination) {
    return `They last worked in the new entity on ${input.lastDayInDestination}. Choose a day after that.`;
  }
  return null;
};

/** What waiting cannot fix. Anything else can be finished before a future move's first day. */
const STOPS_SCHEDULING = new Set([
  "not_employed",
  "already_in_entity",
  "no_last_day",
  "move_date",
  "move_scheduled",
  "type_change_scheduled",
  "exit_case",
]);

export const blocksNow = (blocker: { id: string }, future: boolean) =>
  !future || STOPS_SCHEDULING.has(blocker.id);

const monthsFrom = (from: string, to: string) => {
  const index = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7));
  return Math.max(0, index(to) - index(from) + 1);
};

export const nextMonth = (key: string) => {
  const [year, month] = key.split("-").map(Number) as [number, number];
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
};

const later = (a: string, b: string) => (a > b ? a : b);

/**
 * What is left of a repeating line for the new entity, or null when nothing is. The old entity
 * keeps the instalments on its payslips, and takes one more for each month up to the last one
 * that has no payslip yet. Months are YYYY-MM.
 */
export const instalmentsAfterMove = (
  plan: { totalMonths: number; startsFrom: string },
  old: { taken: number; lastPayslipMonth: string | null; lastMonth: string },
) => {
  const nextDue = old.lastPayslipMonth
    ? later(plan.startsFrom, nextMonth(old.lastPayslipMonth))
    : later(plan.startsFrom, old.lastMonth);
  const totalMonths = plan.totalMonths - old.taken - monthsFrom(nextDue, old.lastMonth);
  return totalMonths > 0
    ? { totalMonths, startsFrom: later(plan.startsFrom, nextMonth(old.lastMonth)) }
    : null;
};

type Field = Parameters<typeof normalizeCustomValue>[0] & { id: string };

const nameKey = (label: string) => label.trim().replace(/\s+/g, " ").toLowerCase();

/** Values whose field also exists, by name, in the new entity and is valid there. */
export const copyableCustomFields = (
  values: ReadonlyArray<{ value: string; definition: Field }>,
  target: ReadonlyArray<Field>,
) => {
  const byName = new Map(target.map((field) => [nameKey(field.label), field]));
  return values.flatMap((row) => {
    const field = byName.get(nameKey(row.definition.label));
    if (!field) return [];
    const checked = normalizeCustomValue(field, row.value);
    return "value" in checked && checked.value
      ? [{ definitionId: field.id, value: checked.value }]
      : [];
  });
};
