import { segmentWorkedMinutes, type SegmentClock } from "./attendance-segments.js";

export type AverageDayInput = {
  /** YYYY-MM-DD in the organization's time zone. */
  workDate: string;
  status: string;
  checkIn: Date | null;
  checkOut: Date | null;
  segments: readonly SegmentClock[];
};

export type AverageWorkingHours = {
  averageMinutes: number | null;
  totalMinutes: number;
  daysCounted: number;
};

/** Full-day leave and absence never count; every other day counts once it has completed work. */
const SKIPPED_STATUSES = new Set(["on_leave", "absent"]);

const daySessions = (day: AverageDayInput): readonly SegmentClock[] => {
  if (day.segments.length) return day.segments;
  // Older imported rows carry only day-level clocks.
  return day.checkIn ? [{ checkIn: day.checkIn, checkOut: day.checkOut }] : [];
};

/**
 * Average hours per worked day. A day counts when it is not in the future, is not full-day leave
 * or absence, and every session has a check-out. Half days and work on weekly offs or holidays
 * count with the hours actually worked.
 */
export const averageWorkingHours = (
  days: readonly AverageDayInput[],
  today: string,
): AverageWorkingHours => {
  let totalMinutes = 0;
  let daysCounted = 0;
  for (const day of days) {
    if (day.workDate > today || SKIPPED_STATUSES.has(day.status)) continue;
    const sessions = daySessions(day);
    // An open session means today is still running or a check-out was missed.
    if (!sessions.length || sessions.some((session) => session.checkOut === null)) continue;
    const minutes = segmentWorkedMinutes(sessions);
    if (minutes <= 0) continue;
    totalMinutes += minutes;
    daysCounted += 1;
  }
  return {
    averageMinutes: daysCounted ? Math.round(totalMinutes / daysCounted) : null,
    totalMinutes,
    daysCounted,
  };
};

const clockMinutes = (value: string | null | undefined) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(value ?? "");
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/** Scheduled working minutes for a shift, net of its break. Overnight shifts wrap past midnight. */
export const shiftWorkingMinutes = (
  shift: { startTime: string; endTime: string; breakMinutes: number } | null | undefined,
) => {
  if (!shift) return null;
  const start = clockMinutes(shift.startTime);
  const end = clockMinutes(shift.endTime);
  if (start === null || end === null) return null;
  const span = end > start ? end - start : end + 24 * 60 - start;
  const net = span - Math.max(0, shift.breakMinutes);
  return net > 0 ? net : null;
};
