export type AttendanceSegmentSpan = {
  checkIn: string;
  checkOut: string | null;
};

type AttendanceClockSource = {
  segments?: readonly AttendanceSegmentSpan[] | null;
  checkIn: string | null;
  checkOut: string | null;
};

/** Prefer stored segments. A missing list falls back to the single day pair. */
export const attendanceSegments = (
  record: AttendanceClockSource | null | undefined,
): AttendanceSegmentSpan[] => {
  if (!record) return [];
  if (record.segments) return [...record.segments];
  if (!record.checkIn) return [];
  return [{ checkIn: record.checkIn, checkOut: record.checkOut }];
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

/** Minutes on the clock, excluding gaps between sessions. An open session runs until `nowMs`. */
export const attendanceWorkedMinutes = (
  record: AttendanceClockSource | null | undefined,
  nowMs = Date.now(),
) => {
  const segments = attendanceSegments(record);
  if (!segments.length) return null;
  let total = 0;
  for (const segment of segments) {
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
) => {
  const minutes = attendanceWorkedMinutes(record, nowMs);
  if (minutes === null) return "—";
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
};
