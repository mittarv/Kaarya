import { describeLeaveDays, parseUnits } from "../leave/leave-units.js";
import { toDateOnly } from "./payroll.helpers.js";

export const PAYSLIP_STATUSES = ["draft", "finalized", "published", "skipped"] as const;
export type PayslipStatus = (typeof PAYSLIP_STATUSES)[number];

export const PAYSLIP_ACTIONS = ["finalize", "reopen", "skip", "restore", "publish"] as const;
export type PayslipAction = (typeof PAYSLIP_ACTIONS)[number];

/** Which statuses each bulk action accepts and where it moves them. */
export const PAYSLIP_TRANSITIONS: Record<
  PayslipAction,
  { from: readonly PayslipStatus[]; to: PayslipStatus }
> = {
  finalize: { from: ["draft"], to: "finalized" },
  reopen: { from: ["finalized"], to: "draft" },
  skip: { from: ["draft", "finalized"], to: "skipped" },
  restore: { from: ["skipped"], to: "draft" },
  publish: { from: ["finalized"], to: "published" },
};

export const canApply = (action: PayslipAction, status: string) =>
  (PAYSLIP_TRANSITIONS[action].from as readonly string[]).includes(status);

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const periodLabel = (year: number, month: number) => `${MONTH_NAMES[month - 1]} ${year}`;

/** The current stint starts at the later of the joining and rejoining dates; tenure keeps joinedOn. */
export const payStartDate = (member: { joinedOn: Date | null; rejoinedOn: Date | null }) => {
  const joined = member.joinedOn ? member.joinedOn.toISOString().slice(0, 10) : null;
  const rejoined = member.rejoinedOn ? member.rejoinedOn.toISOString().slice(0, 10) : null;
  if (!joined) return rejoined;
  return rejoined && rejoined > joined ? rejoined : joined;
};

export const currentStint = (member: {
  joinedOn: Date | null;
  rejoinedOn: Date | null;
  lastWorkingDay: Date | null;
}) => ({
  joinedOn: payStartDate(member),
  lastWorkingDay: member.lastWorkingDay?.toISOString().slice(0, 10) ?? null,
});

/** Stints before the current one, oldest first, as the payslip calculation takes them. */
export const earlierStints = (rows: Array<{ startedOn: Date | null; endedOn: Date }>) =>
  rows
    .map((row) => ({
      from: row.startedOn ? row.startedOn.toISOString().slice(0, 10) : null,
      to: row.endedOn.toISOString().slice(0, 10),
    }))
    .sort((a, b) => a.to.localeCompare(b.to));

/** The stint a payroll month falls in, for the dates printed on its payslip. */
export const stintForPeriod = (
  stints: Array<{ from: string | null; to: string | null }>,
  period: { start: string; end: string },
) =>
  [...stints]
    .reverse()
    .find(
      (stint) =>
        (!stint.from || stint.from <= period.end) && (!stint.to || stint.to >= period.start),
    ) ?? null;

type DateSpan = { from: string | null; to: string | null };

/** Whether any day of the month falls inside both a stint and a salary. */
export const hasPaidDay = (
  stints: DateSpan[],
  salaries: DateSpan[],
  period: { start: string; end: string },
) =>
  stints.some((stint) =>
    salaries.some((salary) => {
      const from = [period.start, stint.from ?? "", salary.from ?? ""].sort().at(-1)!;
      const to = [period.end, stint.to ?? period.end, salary.to ?? period.end].sort()[0]!;
      return from <= to;
    }),
  );

/**
 * The payslip for the month someone leaves in is their full and final settlement, unless they
 * left because they moved to another entity.
 */
export const isFinalSettlement = (
  lastWorkingDay: string | null,
  period: { start: string; end: string },
  moved = false,
) =>
  Boolean(
    !moved && lastWorkingDay && lastWorkingDay >= period.start && lastWorkingDay <= period.end,
  );

export const payrollClosedMessage = (year: number, month: number) =>
  `${periodLabel(year, month)} payroll is closed and its period is locked. Unlock it on the payroll page to make changes.`;

type LockRow = { id: string; periodName: string; startDate: Date; endDate: Date };

/**
 * The lock on a payroll month. `coversMonth` is false when it also covers days of another
 * month or only part of this one, so unlocking it is not a decision about this month alone.
 */
export const periodLockFor = (locks: LockRow[], period: { start: string; end: string }) => {
  const found = locks
    .map((lock) => {
      const startDate = toDateOnly(lock.startDate);
      const endDate = toDateOnly(lock.endDate);
      return {
        id: lock.id,
        periodName: lock.periodName,
        startDate,
        endDate,
        coversMonth: startDate === period.start && endDate === period.end,
      };
    })
    .filter((lock) => lock.startDate <= period.end && lock.endDate >= period.start);
  return found.find((lock) => lock.coversMonth) ?? found[0] ?? null;
};

export const periodKey = (year: number, month: number) =>
  `${year}-${String(month).padStart(2, "0")}`;

/**
 * Payroll can run for the current month (paid at month end) or any earlier one,
 * but not for a month that has not started.
 */
export const periodOpenForPayroll = (year: number, month: number, today: string) =>
  periodKey(year, month) <= today.slice(0, 7);

/** Leave and attendance can only be locked for a month whose last day has passed. */
export const periodHasEnded = (year: number, month: number, today: string) =>
  periodKey(year, month) < today.slice(0, 7);

/** India and most payroll calendars start in April when the entity has not set one. */
export const DEFAULT_FISCAL_YEAR_START_MONTH = 4;

export const fiscalStartMonth = (value: number | null | undefined) =>
  value && value >= 1 && value <= 12 ? value : DEFAULT_FISCAL_YEAR_START_MONTH;

export type UnpaidLeaveRequest = {
  startDate: string;
  endDate: string;
  startHalfDay: string | null;
  endHalfDay: string | null;
};

const asHalf = (value: string | null) => (value === "am" || value === "pm" ? value : null);

/**
 * Days of approved unpaid leave per date, counted the same way the leave request
 * counted them: weekly offs and holidays are free, half days are 0.5. Overlapping
 * requests never take more than a full day.
 */
export const unpaidLeaveByDate = (
  requests: UnpaidLeaveRequest[],
  options: { holidays: ReadonlySet<string>; workingDays: readonly number[] },
) => {
  const holidays = new Map([...options.holidays].map((date) => [date, ""]));
  const byDate = new Map<string, number>();
  for (const request of requests) {
    const days = describeLeaveDays(
      {
        startDate: request.startDate,
        endDate: request.endDate,
        startHalfDay: asHalf(request.startHalfDay),
        endHalfDay: asHalf(request.endHalfDay),
      },
      { holidays, workingDays: options.workingDays },
    );
    for (const day of days) {
      if (day.kind !== "leave") continue;
      const units = parseUnits(day.units) / 100;
      byDate.set(day.date, Math.min(1, (byDate.get(day.date) ?? 0) + units));
    }
  }
  return byDate;
};

/** Loss-of-pay days are entered in half-day steps. */
export const isHalfDayStep = (value: number) =>
  Number.isFinite(value) && Math.round(value * 2) === value * 2;

export const maskAccountNumber = (value: string | null | undefined) => {
  const digits = (value ?? "").replace(/\s/g, "");
  if (!digits) return null;
  return digits.length <= 4 ? digits : `XXXX${digits.slice(-4)}`;
};

const csvCell = (value: string | number | null | undefined) => {
  const text = value === null || value === undefined ? "" : String(value);
  // Leading = + - @ would run as a formula in spreadsheet apps.
  const safe = /^[=+\-@\t\r]/.test(text) && !/^-?\d+(\.\d+)?$/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export const toCsv = (rows: Array<Array<string | number | null | undefined>>) =>
  rows.map((row) => row.map(csvCell).join(",")).join("\r\n");

/** Notes that stop a payslip from being finalized until payroll fixes the cause. */
export const BLOCKING_NOTE_CODES = [
  "negative_net_pay",
  "payroll_deduction_failed",
  "professional_tax_state_missing",
  "arrears_outdated",
] as const;

export const blockingNotes = (notes: ReadonlyArray<{ code: string }>): string[] =>
  notes
    .map((note) => note.code)
    .filter((code) => (BLOCKING_NOTE_CODES as readonly string[]).includes(code));
