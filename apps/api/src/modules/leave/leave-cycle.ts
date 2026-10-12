import { formatUnits, parseUnits } from "./leave-units.js";

/** One leave year: from a joining anniversary to the day before the next one (YYYY-MM-DD). */
export type LeaveCycle = { start: string; end: string };

export type CycleLedgerRow = {
  amount: string;
  entryType: string;
  effectiveFrom: Date | null;
  createdAt: Date;
};

export type CyclePendingLeave = { startDate: Date; dayCount: string };

export type BalanceFigures = {
  entitlement: string;
  carriedForward: string;
  adjusted: string;
  balance: string;
  used: string;
  pending: string;
  available: string;
};

/** Without a joining date the leave year falls back to the calendar year. */
const FALLBACK_RENEWAL = "01-01";

const DAY_MS = 86_400_000;

const dateKey = (value: Date) => value.toISOString().slice(0, 10);

const shiftDays = (isoDate: string, days: number) =>
  dateKey(new Date(Date.parse(`${isoDate}T00:00:00.000Z`) + days * DAY_MS));

const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** 29 Feb joiners renew on 28 Feb in years without one. */
const anniversary = (monthDay: string, year: number) =>
  `${String(year).padStart(4, "0")}-${monthDay === "02-29" && !isLeapYear(year) ? "02-28" : monthDay}`;

/**
 * The leave year containing `date`. On the anniversary itself the new year has started.
 * Returns null before the joining date: there is no leave year yet.
 */
export const leaveCycleFor = (joinedOn: string | null, date: string): LeaveCycle | null => {
  if (joinedOn && date < joinedOn) return null;
  const monthDay = joinedOn ? joinedOn.slice(5) : FALLBACK_RENEWAL;
  const year = Number(date.slice(0, 4));
  const startYear = anniversary(monthDay, year) <= date ? year : year - 1;
  return {
    start: anniversary(monthDay, startYear),
    end: shiftDays(anniversary(monthDay, startYear + 1), -1),
  };
};

const nextCycle = (joinedOn: string | null, cycle: LeaveCycle) =>
  leaveCycleFor(joinedOn, shiftDays(cycle.end, 1))!;

/** Rows dated before the joining date (old 1 January grants) belong to the first leave year. */
const cycleOfDate = (joinedOn: string | null, date: string) =>
  leaveCycleFor(joinedOn, joinedOn && date < joinedOn ? joinedOn : date)!;

/** Requests by leave start date, grants by effective date, adjustments by effective or entry day. */
const anchorOf = (row: CycleLedgerRow) => dateKey(row.effectiveFrom ?? row.createdAt);

const firstCycle = (
  rows: readonly CycleLedgerRow[],
  joinedOn: string | null,
  target: LeaveCycle,
) => {
  let earliest: string | null = null;
  for (const row of rows) {
    const anchor = anchorOf(row);
    if (earliest === null || anchor < earliest) earliest = anchor;
  }
  if (earliest === null) return target;
  const first = cycleOfDate(joinedOn, earliest);
  return first.start < target.start ? first : target;
};

/** Every leave year from the earliest ledger row up to and including `target`. */
const cyclesThrough = (
  rows: readonly CycleLedgerRow[],
  joinedOn: string | null,
  target: LeaveCycle,
) => {
  const out: LeaveCycle[] = [];
  for (
    let cycle = firstCycle(rows, joinedOn, target);
    cycle.start <= target.start;
    cycle = nextCycle(joinedOn, cycle)
  ) {
    out.push(cycle);
  }
  return out;
};

/**
 * Leave years up to `target` that have no opening grant yet. Nothing is granted for a
 * leave year that starts after the employee's last working day.
 */
export const cyclesMissingOpening = (args: {
  rows: readonly CycleLedgerRow[];
  joinedOn: string | null;
  lastWorkingDay: string | null;
  target: LeaveCycle;
}): LeaveCycle[] => {
  const opened = new Set<string>();
  for (const row of args.rows) {
    if (row.entryType === "opening") {
      opened.add(cycleOfDate(args.joinedOn, anchorOf(row)).start);
    }
  }
  return cyclesThrough(args.rows, args.joinedOn, args.target).filter(
    (cycle) =>
      !opened.has(cycle.start) &&
      (args.lastWorkingDay === null || cycle.start <= args.lastWorkingDay),
  );
};

type CycleTotals = {
  opening: number | null;
  storedCarry: number | null;
  adjusted: number;
  used: number;
  other: number;
};

const carryOver = (
  previousMinor: number,
  carryForward: boolean,
  maxCarryForward: number | null,
) => {
  if (!carryForward || previousMinor <= 0) return 0;
  return maxCarryForward === null
    ? previousMinor
    : Math.min(previousMinor, parseUnits(maxCarryForward));
};

const figures = (totals: {
  balance: number;
  carried: number;
  adjusted: number;
  used: number;
  pending: number;
}): BalanceFigures => ({
  entitlement: formatUnits(Math.max(0, totals.balance + totals.used)),
  carriedForward: formatUnits(totals.carried),
  adjusted: formatUnits(totals.adjusted),
  balance: formatUnits(totals.balance),
  used: formatUnits(Math.max(0, totals.used)),
  pending: formatUnits(totals.pending),
  available: formatUnits(totals.balance - totals.pending),
});

/**
 * Balance of one leave year, walked forward from the earliest ledger row so carry-forward is
 * always derived from the current ledger (a late approval or cancellation updates it).
 *
 * Only the first opening in a leave year counts, so old 1 January grants or a changed joining
 * date never grant twice. A year holding a stored carry-forward row (written before carry was
 * derived) uses that row instead of deriving another.
 *
 * Comp-off credits expire on their own dates, so a comp-off balance is the all-time sum.
 * Any other type has nothing before the joining date (`cycle` null).
 */
export const computeBalance = (args: {
  rows: readonly CycleLedgerRow[];
  pending: readonly CyclePendingLeave[];
  joinedOn: string | null;
  cycle: LeaveCycle | null;
  carryForward: boolean;
  maxCarryForward: number | null;
  compOff: boolean;
}): BalanceFigures => {
  const target = args.cycle;
  if (args.compOff) {
    let balance = 0;
    let adjusted = 0;
    let used = 0;
    for (const row of args.rows) {
      const amount = parseUnits(row.amount);
      balance += amount;
      if (row.entryType === "adjustment") adjusted += amount;
      if (row.entryType === "request_debit" || row.entryType === "request_credit") used -= amount;
    }
    let pending = 0;
    for (const leave of args.pending) pending += parseUnits(leave.dayCount);
    return figures({ balance, carried: 0, adjusted, used, pending });
  }

  let result = figures({ balance: 0, carried: 0, adjusted: 0, used: 0, pending: 0 });
  if (!target) return result;

  const byCycle = new Map<string, CycleTotals>();
  const ordered = args.rows.toSorted((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const row of ordered) {
    const key = cycleOfDate(args.joinedOn, anchorOf(row)).start;
    if (key > target.start) continue;
    const totals = byCycle.get(key) ?? {
      opening: null,
      storedCarry: null,
      adjusted: 0,
      used: 0,
      other: 0,
    };
    const amount = parseUnits(row.amount);
    if (row.entryType === "opening") totals.opening ??= amount;
    else if (row.entryType === "carry_forward")
      totals.storedCarry = (totals.storedCarry ?? 0) + amount;
    else if (row.entryType === "adjustment") totals.adjusted += amount;
    else if (row.entryType === "request_debit" || row.entryType === "request_credit") {
      totals.used -= amount;
    } else totals.other += amount;
    byCycle.set(key, totals);
  }

  let previous: number | null = null;
  for (const cycle of cyclesThrough(args.rows, args.joinedOn, target)) {
    const totals = byCycle.get(cycle.start);
    const carried: number =
      totals?.storedCarry ??
      (previous === null ? 0 : carryOver(previous, args.carryForward, args.maxCarryForward));
    const balance: number =
      (totals?.opening ?? 0) +
      carried +
      (totals?.adjusted ?? 0) -
      (totals?.used ?? 0) +
      (totals?.other ?? 0);
    previous = balance;
    if (cycle.start === target.start) {
      let pending = 0;
      for (const leave of args.pending) {
        if (cycleOfDate(args.joinedOn, dateKey(leave.startDate)).start === cycle.start) {
          pending += parseUnits(leave.dayCount);
        }
      }
      result = figures({
        balance,
        carried,
        adjusted: totals?.adjusted ?? 0,
        used: totals?.used ?? 0,
        pending,
      });
    }
  }
  return result;
};
