import { localTodayIso } from "./leave";

/** Matches DEFAULT_REGULARIZATION_WINDOW_DAYS in the API. */
export const REGULARIZATION_WINDOW_DAYS = 7;

/** Matches REGULARIZATION_STATUSES in the API. */
export const REGULARIZATION_STATUSES = ["present", "late", "half_day"] as const;

type DayRecord = { status: string; leaveRequestId?: string | null };

/** Matches isCorrectableDay in the API. */
const isCorrectableDay = (record: DayRecord) =>
  record.status !== "holiday" && record.status !== "weekly_off" && !record.leaveRequestId;

const shiftIsoDate = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** Days an employee may still correct: the last week up to and including today. */
export const regularizationDateBounds = (today: string = localTodayIso()) => ({
  min: shiftIsoDate(today, -(REGULARIZATION_WINDOW_DAYS - 1)),
  max: today,
});

/** Combine a picked day and a wall-clock time into the ISO instant the API expects. */
export const proposedInstant = (workDate: string, time: string): string | null => {
  if (!workDate || !time) return null;
  const local = new Date(`${workDate}T${time}`);
  return Number.isNaN(local.getTime()) ? null : local.toISOString();
};

export type CorrectableDay = { date: string; status: string | null };

/**
 * Days in the window that can still be corrected, newest first. Holidays, weekly offs,
 * leave days and days that already have a pending request are left out.
 */
export const correctableDays = (args: {
  today?: string;
  recordsByDate: ReadonlyMap<string, DayRecord>;
  workingDays?: readonly number[] | null;
  pendingDates?: ReadonlySet<string>;
}): CorrectableDay[] => {
  const { min, max } = regularizationDateBounds(args.today);
  const out: CorrectableDay[] = [];
  for (let date = max; date >= min; date = shiftIsoDate(date, -1)) {
    const record = args.recordsByDate.get(date);
    if (record && !isCorrectableDay(record)) continue;
    const weekday = new Date(`${date}T00:00:00.000Z`).getUTCDay();
    if (!record && args.workingDays?.length && !args.workingDays.includes(weekday)) continue;
    if (args.pendingDates?.has(date)) continue;
    out.push({ date, status: record?.status ?? null });
  }
  return out;
};

export const attendanceStatusLabel = (status: string) => {
  const text = status.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** What the day picker says about a day that can still be corrected. */
export const correctableDayLabel = (day: CorrectableDay) =>
  `${formatWorkDate(day.date)} · ${
    !day.status || day.status === "on_leave" ? "No check-in" : attendanceStatusLabel(day.status)
  }`;

export const formatClockTime = (iso: string | null | undefined) => {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
};

export const formatWorkDate = (iso: string | null | undefined) => {
  if (!iso) return "—";
  const date = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString("en-GB", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

/** "Present · 09:30 AM – 07:00 PM" for a requested or recorded day. */
export const describeAttendance = (args: {
  status?: string | null;
  checkIn?: string | null;
  checkOut?: string | null;
}) => {
  const checkIn = formatClockTime(args.checkIn);
  const checkOut = formatClockTime(args.checkOut);
  const times = checkIn || checkOut ? `${checkIn ?? "—"} – ${checkOut ?? "—"}` : null;
  const parts = [args.status ? attendanceStatusLabel(args.status) : null, times].filter(Boolean);
  return parts.length ? parts.join(" · ") : "—";
};
