/** Fixed decimal scale for leave day counts and ledger amounts. */
export const LEAVE_UNIT_SCALE = 2;

const SCALE_FACTOR = 10 ** LEAVE_UNIT_SCALE;

export type HalfDayPeriod = "am" | "pm";

export type LeaveDateRange = {
  startDate: string;
  endDate: string;
  startHalfDay?: HalfDayPeriod | null;
  endHalfDay?: HalfDayPeriod | null;
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const assertDate = (value: string, label: string) => {
  if (!DATE_RE.test(value)) {
    throw new Error(`Invalid ${label}: expected YYYY-MM-DD.`);
  }
};

/** Parse a fixed-scale decimal string into integer minor units (×100). */
export const parseUnits = (value: string | number): number => {
  const raw = typeof value === "number" ? value.toFixed(LEAVE_UNIT_SCALE) : String(value).trim();
  if (!/^-?\d+(\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid leave units: ${value}`);
  }
  const negative = raw.startsWith("-");
  const [wholePart, fracPart = ""] = (negative ? raw.slice(1) : raw).split(".");
  const padded = `${fracPart}${"0".repeat(LEAVE_UNIT_SCALE)}`.slice(0, LEAVE_UNIT_SCALE);
  const minor =
    Number.parseInt(wholePart || "0", 10) * SCALE_FACTOR + Number.parseInt(padded || "0", 10);
  return negative ? -minor : minor;
};

/** Format integer minor units as a fixed-scale decimal string. */
export const formatUnits = (minor: number): string => {
  const negative = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / SCALE_FACTOR);
  const frac = String(abs % SCALE_FACTOR).padStart(LEAVE_UNIT_SCALE, "0");
  return `${negative ? "-" : ""}${whole}.${frac}`;
};

export const addUnits = (a: string, b: string): string =>
  formatUnits(parseUnits(a) + parseUnits(b));

export const compareUnits = (a: string, b: string): number => {
  const diff = parseUnits(a) - parseUnits(b);
  return diff === 0 ? 0 : diff < 0 ? -1 : 1;
};

const utcDay = (isoDate: string) => {
  assertDate(isoDate, "date");
  return Date.UTC(
    Number(isoDate.slice(0, 4)),
    Number(isoDate.slice(5, 7)) - 1,
    Number(isoDate.slice(8, 10)),
  );
};

export type DayCountOptions = {
  /** YYYY-MM-DD dates to skip (holidays, etc.). */
  excludeDates?: ReadonlySet<string>;
  /**
   * UTC weekday numbers that count as working days (0 = Sunday … 6 = Saturday).
   * When set, non-working days are excluded from the count.
   */
  workingDays?: readonly number[];
};

const eachDateKey = (startDate: string, endDate: string): string[] => {
  const out: string[] = [];
  let cursor = utcDay(startDate);
  const end = utcDay(endDate);
  while (cursor <= end) {
    out.push(new Date(cursor).toISOString().slice(0, 10));
    cursor += 86_400_000;
  }
  return out;
};

const isCountableDay = (isoDate: string, options?: DayCountOptions): boolean => {
  if (options?.excludeDates?.has(isoDate)) {
    return false;
  }
  if (options?.workingDays && options.workingDays.length > 0) {
    const weekday = new Date(`${isoDate}T00:00:00.000Z`).getUTCDay();
    if (!options.workingDays.includes(weekday)) {
      return false;
    }
  }
  return true;
};

/**
 * Day count with half-day ends:
 * - Single day: am or pm → 0.50; both / neither → 1.00 (or 0.50 if only one half set).
 * - Multi-day: subtract 0.50 for startHalfDay and/or endHalfDay on countable ends.
 * - Optional holiday / weekend exclusion via `options`.
 */
export const computeDayCount = (input: LeaveDateRange, options?: DayCountOptions): string => {
  const { startDate, endDate } = input;
  const startHalf = input.startHalfDay ?? null;
  const endHalf = input.endHalfDay ?? null;
  const dates = eachDateKey(startDate, endDate).filter((d) => isCountableDay(d, options));

  if (dates.length === 0) {
    return formatUnits(0);
  }

  if (dates.length === 1) {
    const only = dates[0]!;
    const isStart = only === startDate;
    const isEnd = only === endDate;
    const half =
      isStart && isEnd ? startHalf || endHalf : isStart ? startHalf : isEnd ? endHalf : null;
    if (startHalf && endHalf && startHalf !== endHalf && isStart && isEnd) {
      return formatUnits(SCALE_FACTOR);
    }
    if (half) {
      return formatUnits(SCALE_FACTOR / 2);
    }
    return formatUnits(SCALE_FACTOR);
  }

  let minor = dates.length * SCALE_FACTOR;
  if (startHalf && dates[0] === startDate) minor -= SCALE_FACTOR / 2;
  if (endHalf && dates[dates.length - 1] === endDate) minor -= SCALE_FACTOR / 2;
  return formatUnits(minor);
};

export type LeaveDayBreakdown = {
  date: string;
  kind: "leave" | "holiday" | "week_off";
  units: string;
  half: "am" | "pm" | null;
  holidayName: string | null;
};

/** Per-date view of a range using the same rules as `computeDayCount`. */
export const describeLeaveDays = (
  input: LeaveDateRange,
  options: { holidays?: ReadonlyMap<string, string>; workingDays?: readonly number[] } = {},
): LeaveDayBreakdown[] => {
  const { startDate, endDate } = input;
  const startHalf = input.startHalfDay ?? null;
  const endHalf = input.endHalfDay ?? null;
  const excludeDates = new Set(options.holidays?.keys() ?? []);
  return eachDateKey(startDate, endDate).map((date) => {
    const holidayName = options.holidays?.get(date) ?? null;
    if (holidayName !== null) {
      return { date, kind: "holiday", units: formatUnits(0), half: null, holidayName };
    }
    if (!isCountableDay(date, { excludeDates, workingDays: options.workingDays })) {
      return { date, kind: "week_off", units: formatUnits(0), half: null, holidayName: null };
    }
    let half: "am" | "pm" | null = null;
    if (date === startDate && date === endDate) {
      half = startHalf && endHalf && startHalf !== endHalf ? null : startHalf || endHalf;
    } else if (date === startDate) {
      half = startHalf;
    } else if (date === endDate) {
      half = endHalf;
    }
    return {
      date,
      kind: "leave",
      units: formatUnits(half ? SCALE_FACTOR / 2 : SCALE_FACTOR),
      half,
      holidayName: null,
    };
  });
};

/**
 * Takes one date out of a leave. The other days keep exactly what they were charged,
 * even if holidays or working days changed since. Null when no leave was taken that date;
 * an empty `kept` means it was the only day of leave.
 */
export const splitLeaveAroundDay = (
  leave: LeaveDateRange & { dayCount: string },
  days: readonly LeaveDayBreakdown[],
  date: string,
) => {
  const unitsWhere = (match: (day: string) => boolean) =>
    days.reduce((sum, day) => (match(day.date) ? sum + parseUnits(day.units) : sum), 0);
  const taken = Math.min(
    unitsWhere((day) => day === date),
    parseUnits(leave.dayCount),
  );
  if (taken <= 0) return null;

  const left = parseUnits(leave.dayCount) - taken;
  const hasBefore = unitsWhere((day) => day < date) > 0;
  const unitsAfter = unitsWhere((day) => day > date);
  const after = hasBefore ? Math.min(left, unitsAfter) : unitsAfter > 0 ? left : 0;
  const before = hasBefore ? left - after : 0;

  const startHalfDay = leave.startHalfDay ?? null;
  const endHalfDay = leave.endHalfDay ?? null;
  const shift = (by: number) => new Date(utcDay(date) + by * 86_400_000).toISOString().slice(0, 10);
  return {
    cancelled: {
      startDate: date,
      endDate: date,
      startHalfDay: date === leave.startDate ? startHalfDay : null,
      endHalfDay: date === leave.endDate ? endHalfDay : null,
      dayCount: formatUnits(taken),
    },
    kept: [
      {
        startDate: leave.startDate,
        endDate: shift(-1),
        startHalfDay,
        endHalfDay: null,
        dayCount: formatUnits(before),
      },
      {
        startDate: shift(1),
        endDate: leave.endDate,
        startHalfDay: null,
        endHalfDay,
        dayCount: formatUnits(after),
      },
    ].filter((part) => parseUnits(part.dayCount) > 0),
  };
};

/**
 * Half-day intervals on the same calendar day: AM and PM do not overlap.
 * Full-day ranges overlap any half or full day on shared dates.
 */
export const rangesOverlap = (a: LeaveDateRange, b: LeaveDateRange): boolean => {
  const aStart = utcDay(a.startDate);
  const aEnd = utcDay(a.endDate);
  const bStart = utcDay(b.startDate);
  const bEnd = utcDay(b.endDate);

  if (aEnd < bStart || bEnd < aStart) {
    return false;
  }

  // Shared interior full days always overlap.
  const overlapStart = Math.max(aStart, bStart);
  const overlapEnd = Math.min(aEnd, bEnd);
  if (overlapStart < overlapEnd) {
    return true;
  }

  // Exactly one shared calendar day.
  const shared = overlapStart;
  const aIsStart = shared === aStart;
  const aIsEnd = shared === aEnd;
  const bIsStart = shared === bStart;
  const bIsEnd = shared === bEnd;

  const periodFor = (
    range: LeaveDateRange,
    isStart: boolean,
    isEnd: boolean,
  ): HalfDayPeriod | "full" => {
    if (isStart && isEnd) {
      const half = range.startHalfDay ?? range.endHalfDay ?? null;
      if (range.startHalfDay && range.endHalfDay && range.startHalfDay !== range.endHalfDay) {
        return "full";
      }
      return half ?? "full";
    }
    if (isStart) {
      return range.startHalfDay ?? "full";
    }
    if (isEnd) {
      return range.endHalfDay ?? "full";
    }
    return "full";
  };

  const aPeriod = periodFor(a, aIsStart, aIsEnd);
  const bPeriod = periodFor(b, bIsStart, bIsEnd);

  if (aPeriod === "full" || bPeriod === "full") {
    return true;
  }
  return aPeriod === bPeriod;
};
