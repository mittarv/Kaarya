export type AttendanceSegmentSpan = {
  checkIn: string;
  checkOut: string | null;
  source?: string | null;
};

export const BIOMETRIC_CHECKOUT_REQUIRED = "Check out using a biometric device";

type AttendanceClockSource = {
  workDate?: string | null;
  shiftType?: { startTime?: string | null; endTime?: string | null } | null;
  segments?: readonly AttendanceSegmentSpan[] | null;
  checkIn: string | null;
  checkOut: string | null;
  statusSource?: string | null;
};

/** Prefer stored segments. A missing list falls back to the single day pair. */
export const attendanceSegments = (
  record: AttendanceClockSource | null | undefined,
): AttendanceSegmentSpan[] => {
  if (!record) return [];
  if (record.segments?.length) return [...record.segments];
  if (!record.checkIn) return [];
  return [{ checkIn: record.checkIn, checkOut: record.checkOut, source: record.statusSource }];
};

export const openAttendanceSegment = (record: AttendanceClockSource | null | undefined) =>
  attendanceSegments(record).find((segment) => !segment.checkOut) ?? null;

/** YYYY-MM-DD for now in an IANA timezone, or the viewer's local zone when none is set. */
export const todayInTimeZone = (timeZone?: string | null, now: Date = new Date()) => {
  const zone = timeZone?.trim();
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: zone || undefined,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);
  } catch {
    return now.toLocaleDateString("en-CA");
  }
};

const shiftIsoDate = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** Expected missed check-out calendar date (YYYY-MM-DD) from workDate and assigned shift. */
export const expectedMissedCheckoutDate = (
  workDate: string,
  shiftType?: { startTime?: string | null; endTime?: string | null } | null,
) => {
  const start = shiftType?.startTime?.slice(0, 5);
  const end = shiftType?.endTime?.slice(0, 5);
  if (start && end && end < start) {
    return shiftIsoDate(workDate, 1);
  }
  return workDate;
};

const isLiveAttendanceClock = (
  record: AttendanceClockSource,
  nowMs: number,
  timeZone?: string | null,
) => {
  const workDate = record.workDate?.slice(0, 10);
  if (!workDate) return true;
  const now = new Date(nowMs);
  const today = todayInTimeZone(timeZone, now);
  if (workDate >= today) return true;
  const startTime = record.shiftType?.startTime;
  const endTime = record.shiftType?.endTime;
  if (startTime && endTime && endTime < startTime && workDate === shiftIsoDate(today, -1)) {
    const [endH, endM] = endTime.slice(0, 5).split(":").map(Number);
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: timeZone?.trim() || undefined,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).formatToParts(now);
      const nowH = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
      const nowM = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
      return nowH * 60 + nowM < (endH ?? 0) * 60 + (endM ?? 0);
    } catch {
      return now.getHours() * 60 + now.getMinutes() < (endH ?? 0) * 60 + (endM ?? 0);
    }
  }
  return false;
};

/** Minutes on the clock, excluding gaps between sessions. An open session runs until `nowMs` only while live. */
export const attendanceWorkedMinutes = (
  record: AttendanceClockSource | null | undefined,
  nowMs = Date.now(),
  timeZone?: string | null,
) => {
  const segments = attendanceSegments(record);
  if (!segments.length || !record) return null;
  const includeOpen = isLiveAttendanceClock(record, nowMs, timeZone);
  const hasClosed = segments.some((segment) => Boolean(segment.checkOut));
  if (!includeOpen && !hasClosed) return null;
  let total = 0;
  for (const segment of segments) {
    if (!segment.checkOut && !includeOpen) continue;
    const start = new Date(segment.checkIn).getTime();
    const end = segment.checkOut ? new Date(segment.checkOut).getTime() : nowMs;
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) continue;
    total += end - start;
  }
  return Math.floor(total / 60_000);
};

export const formatAttendanceHours = (
  record: AttendanceClockSource | null | undefined,
  nowMs = Date.now(),
  timeZone?: string | null,
) => {
  const minutes = attendanceWorkedMinutes(record, nowMs, timeZone);
  if (minutes === null) return "—";
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};
