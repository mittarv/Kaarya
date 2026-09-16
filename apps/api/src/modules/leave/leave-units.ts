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

const daysBetweenInclusive = (startDate: string, endDate: string) => {
  const start = utcDay(startDate);
  const end = utcDay(endDate);
  if (end < start) {
    throw new Error("endDate must be on or after startDate.");
  }
  return Math.floor((end - start) / 86_400_000) + 1;
};

/**
 * Day count with half-day ends:
 * - Single day: am or pm → 0.50; both / neither → 1.00 (or 0.50 if only one half set).
 * - Multi-day: subtract 0.50 for startHalfDay and/or endHalfDay.
 */
export const computeDayCount = (input: LeaveDateRange): string => {
  const { startDate, endDate } = input;
  const startHalf = input.startHalfDay ?? null;
  const endHalf = input.endHalfDay ?? null;
  const days = daysBetweenInclusive(startDate, endDate);

  if (days === 1) {
    if (startHalf && endHalf && startHalf !== endHalf) {
      return formatUnits(SCALE_FACTOR); // am+pm same day = full day
    }
    if (startHalf || endHalf) {
      return formatUnits(SCALE_FACTOR / 2);
    }
    return formatUnits(SCALE_FACTOR);
  }

  let minor = days * SCALE_FACTOR;
  if (startHalf) minor -= SCALE_FACTOR / 2;
  if (endHalf) minor -= SCALE_FACTOR / 2;
  return formatUnits(minor);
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
