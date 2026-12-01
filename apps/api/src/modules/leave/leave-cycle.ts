import { formatUnits, parseUnits } from "./leave-units.js";

/** One leave cycle: a leave year, or a fixed number of days (YYYY-MM-DD). */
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

/**
 * How a leave type's cycles are drawn.
 * `intervalDays` null is a leave year. A pending edit stays on `intervalDays` until the
 * cycle that contains `nextSetOn` ends, then steps by `nextIntervalDays` from that boundary.
 * `nextIntervalDays` 0 means the next cycle returns to a leave year.
 * The schedule is kept (not copied onto the leave type during a balance read) because each
 * employee crosses that boundary on a different day.
 */
export type CycleRule = {
  intervalDays: number | null;
  nextIntervalDays?: number | null;
  nextSetOn?: string | null;
};

/** What an edit of the reset interval should store. */
export type PlannedReset = {
  resetIntervalDays: number | null;
  nextResetIntervalDays: number | null;
  nextResetSetOn: string | null;
};

/** Without a joining date the leave year falls back to the calendar year. */
const FALLBACK_RENEWAL = "01-01";

/** N-day cycles with no joining date share this anchor so the windows stay continuous. */
const INTERVAL_EPOCH = "1970-01-01";

const DAY_MS = 86_400_000;

const dateKey = (value: Date) => value.toISOString().slice(0, 10);

const shiftDays = (isoDate: string, days: number) =>
  dateKey(new Date(Date.parse(`${isoDate}T00:00:00.000Z`) + days * DAY_MS));

const isLeapYear = (year: number) => (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/** 29 Feb joiners renew on 28 Feb in years without one. */
const anniversary = (monthDay: string, year: number) =>
  `${String(year).padStart(4, "0")}-${monthDay === "02-29" && !isLeapYear(year) ? "02-28" : monthDay}`;

const LEAVE_YEAR: CycleRule = { intervalDays: null };

const missingNumber = (days: number | null | undefined): days is null | undefined =>
  days === undefined || days === null;

const intervalOf = (days: number | null | undefined) =>
  !missingNumber(days) && days > 0 ? days : null;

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

const fixedCycle = (anchor: string, date: string, intervalDays: number): LeaveCycle | null => {
  if (date < anchor) return null;
  const elapsed = Math.round(
    (Date.parse(`${date}T00:00:00.000Z`) - Date.parse(`${anchor}T00:00:00.000Z`)) / DAY_MS,
  );
  const index = Math.floor(elapsed / intervalDays);
  const start = shiftDays(anchor, index * intervalDays);
  return { start, end: shiftDays(start, intervalDays - 1) };
};

/** Leave year from the joining anniversary, or a fixed window from the joining date. */
const cycleWith = (joinedOn: string | null, date: string, intervalDays: number | null) => {
  if (intervalDays === null) return leaveCycleFor(joinedOn, date);
  const anchor = joinedOn ?? INTERVAL_EPOCH;
  if (joinedOn && date < joinedOn) return null;
  return fixedCycle(anchor, date, intervalDays);
};

/**
 * The cycle containing `date` under `rule`. A pending interval does not move the cycle that
 * contains `nextSetOn`. The following cycle starts the day after that one and uses the new length.
 */
export const leaveCycleForRule = (
  joinedOn: string | null,
  date: string,
  rule: CycleRule = LEAVE_YEAR,
): LeaveCycle | null => {
  const interval = intervalOf(rule.intervalDays);
  if (missingNumber(rule.nextIntervalDays) || !rule.nextSetOn) {
    return cycleWith(joinedOn, date, interval);
  }
  const nextLength = intervalOf(rule.nextIntervalDays);
  if (joinedOn && rule.nextSetOn < joinedOn) {
    return cycleWith(joinedOn, date, nextLength);
  }
  const holding = cycleWith(joinedOn, rule.nextSetOn, interval);
  if (!holding) return cycleWith(joinedOn, date, nextLength);
  const transition = shiftDays(holding.end, 1);
  if (date < transition) return cycleWith(joinedOn, date, interval);
  return cycleWith(transition, date, nextLength);
};

/** Interval that applies on `date`. Null is a leave year. */
export const effectiveIntervalDays = (
  joinedOn: string | null,
  date: string,
  rule: CycleRule = LEAVE_YEAR,
): number | null => {
  const interval = intervalOf(rule.intervalDays);
  if (missingNumber(rule.nextIntervalDays) || !rule.nextSetOn) return interval;
  const nextLength = intervalOf(rule.nextIntervalDays);
  if (joinedOn && rule.nextSetOn < joinedOn) return nextLength;
  const holding = cycleWith(joinedOn, rule.nextSetOn, interval);
  if (!holding) return nextLength;
  return date < shiftDays(holding.end, 1) ? interval : nextLength;
};

/**
 * Stores an edit of the reset interval. With no opening grant yet, the new value applies
 * immediately. Otherwise the current cycle keeps `current` and the edit waits for the next one.
 * Saving the value already in effect clears a pending edit. Saving the pending value again
 * leaves its start date alone.
 */
export const cycleRuleFromType = (type: {
  resetIntervalDays?: number | null;
  nextResetIntervalDays?: number | null;
  nextResetSetOn?: Date | string | null;
}): CycleRule => ({
  intervalDays: type.resetIntervalDays ?? null,
  nextIntervalDays: type.nextResetIntervalDays ?? null,
  nextSetOn:
    type.nextResetSetOn === undefined || type.nextResetSetOn === null
      ? null
      : typeof type.nextResetSetOn === "string"
        ? type.nextResetSetOn.slice(0, 10)
        : type.nextResetSetOn.toISOString().slice(0, 10),
});

export const planLeaveReset = (args: {
  hasOpening: boolean;
  current: number | null;
  pending: number | null;
  requested: number | null;
  today: string;
  setOn: string | null;
}): PlannedReset => {
  if (!args.hasOpening) {
    return {
      resetIntervalDays: args.requested,
      nextResetIntervalDays: null,
      nextResetSetOn: null,
    };
  }
  const pendingRequested = missingNumber(args.pending) ? null : intervalOf(args.pending);
  if (!missingNumber(args.pending) && pendingRequested === args.requested && args.setOn) {
    return {
      resetIntervalDays: args.current,
      nextResetIntervalDays: args.pending,
      nextResetSetOn: args.setOn,
    };
  }
  if (args.requested === args.current) {
    return {
      resetIntervalDays: args.current,
      nextResetIntervalDays: null,
      nextResetSetOn: null,
    };
  }
  return {
    resetIntervalDays: args.current,
    nextResetIntervalDays: missingNumber(args.requested) ? 0 : args.requested,
    nextResetSetOn: args.today,
  };
};

const nextCycle = (joinedOn: string | null, cycle: LeaveCycle, rule: CycleRule) =>
  leaveCycleForRule(joinedOn, shiftDays(cycle.end, 1), rule)!;

/** Rows dated before the joining date (old 1 January grants) belong to the first cycle. */
const cycleOfDate = (joinedOn: string | null, date: string, rule: CycleRule) => {
  const clamped = joinedOn && date < joinedOn ? joinedOn : date;
  return leaveCycleForRule(joinedOn, clamped, rule)!;
};

/** Requests by leave start date, grants by effective date, adjustments by effective or entry day. */
const anchorOf = (row: CycleLedgerRow) => dateKey(row.effectiveFrom ?? row.createdAt);

const firstCycle = (
  rows: readonly CycleLedgerRow[],
  joinedOn: string | null,
  target: LeaveCycle,
  rule: CycleRule,
) => {
  let earliest: string | null = null;
  for (const row of rows) {
    const anchor = anchorOf(row);
    if (earliest === null || anchor < earliest) earliest = anchor;
  }
  if (earliest === null) return target;
  const first = cycleOfDate(joinedOn, earliest, rule);
  return first.start < target.start ? first : target;
};

/**
 * Every cycle from the earliest ledger row up to and including `target`.
 * The walk stops only when the next cycle does not move forward, so a one-day
 * reset still reaches a balance many years after the first opening.
 */
const cyclesThrough = (
  rows: readonly CycleLedgerRow[],
  joinedOn: string | null,
  target: LeaveCycle,
  rule: CycleRule,
) => {
  const out: LeaveCycle[] = [];
  let cycle = firstCycle(rows, joinedOn, target, rule);
  while (cycle.start <= target.start) {
    out.push(cycle);
    const next = nextCycle(joinedOn, cycle, rule);
    if (next.start <= cycle.start) break;
    cycle = next;
  }
  return out;
};

/**
 * Cycles up to `target` that have no opening grant yet. Nothing is granted for a
 * cycle that starts after the employee's last working day.
 */
export const cyclesMissingOpening = (args: {
  rows: readonly CycleLedgerRow[];
  joinedOn: string | null;
  lastWorkingDay: string | null;
  target: LeaveCycle;
  rule?: CycleRule;
}): LeaveCycle[] => {
  const rule = args.rule ?? LEAVE_YEAR;
  const opened = new Set<string>();
  for (const row of args.rows) {
    if (row.entryType === "opening") {
      opened.add(cycleOfDate(args.joinedOn, anchorOf(row), rule).start);
    }
  }
  return cyclesThrough(args.rows, args.joinedOn, args.target, rule).filter(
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
 * Balance of one cycle, walked forward from the earliest ledger row so carry-forward is
 * always derived from the current ledger (a late approval or cancellation updates it).
 *
 * Only the first opening in a cycle counts, so old 1 January grants or a changed joining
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
  rule?: CycleRule;
}): BalanceFigures => {
  const target = args.cycle;
  const rule = args.rule ?? LEAVE_YEAR;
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
    const key = cycleOfDate(args.joinedOn, anchorOf(row), rule).start;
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
  for (const cycle of cyclesThrough(args.rows, args.joinedOn, target, rule)) {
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
        if (cycleOfDate(args.joinedOn, dateKey(leave.startDate), rule).start === cycle.start) {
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
