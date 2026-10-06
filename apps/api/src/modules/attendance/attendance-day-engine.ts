import type { Prisma } from "../../lib/prisma.js";
import { prisma } from "../../lib/prisma.js";
import { holidayDatesInRange, workingDaysForOrg } from "../leave/leave.service.js";
import type { AttendanceStatusValue } from "./attendance.constants.js";

type Db = Prisma.TransactionClient | typeof prisma;

const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
const dateKey = (value: Date) => value.toISOString().slice(0, 10);

export type LateMarkRuleV1 = {
  v: 1;
  graceMinutes: number;
  afterMarksLate: number;
  afterMarksAbsent?: number;
};

export type DayEngineShift = {
  id: string;
  startTime: string;
  endTime: string;
  lateMarkRule: LateMarkRuleV1 | null;
};

export type DayEngineLeave = {
  id: string;
  startDate: string;
  endDate: string;
  startHalfDay: string | null;
  endHalfDay: string | null;
};

export type ResolveAttendanceInput = {
  workDate: string;
  workingDays: number[];
  holidayDates: Set<string>;
  approvedLeave: DayEngineLeave | null;
  checkIn: Date | null;
  checkOut: Date | null;
  shift: DayEngineShift | null;
  /** IANA timezone for comparing punches to shift wall-clock times. */
  timeZone?: string;
};

export type ResolveAttendanceResult = {
  status: AttendanceStatusValue;
  leaveRequestId: string | null;
  statusSource: string;
};

const parseLateMarkRule = (value: unknown): LateMarkRuleV1 | null => {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  if (row.v !== 1 || typeof row.graceMinutes !== "number") return null;
  return {
    v: 1,
    graceMinutes: row.graceMinutes,
    afterMarksLate: typeof row.afterMarksLate === "number" ? row.afterMarksLate : 1,
    afterMarksAbsent: typeof row.afterMarksAbsent === "number" ? row.afterMarksAbsent : undefined,
  };
};

/** Minutes from midnight for HH:mm / HH:mm:ss shift times (org wall-clock). */
export const minutesFromMidnight = (time: string) => {
  const [h, m] = time.split(":").map((part) => Number.parseInt(part, 10));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
};

/** Wall-clock minutes-from-midnight for an instant in an IANA timezone. */
export const wallClockMinutes = (instant: Date, timeZone: string) => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const hour = Number(parts.find((part) => part.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((part) => part.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
};

export const isLateAgainstShift = (
  checkIn: Date,
  shiftStartTime: string,
  graceMinutes: number,
  timeZone = "UTC",
) => {
  const startMinutes = minutesFromMidnight(shiftStartTime);
  const checkMinutes = wallClockMinutes(checkIn, timeZone);
  return checkMinutes > startMinutes + graceMinutes;
};

/**
 * Design order: weekly off → holiday (only if attached) → on leave → punches + shift rules.
 */
export const resolveAttendanceStatus = (input: ResolveAttendanceInput): ResolveAttendanceResult => {
  const dow = toDate(input.workDate).getUTCDay();
  if (!input.workingDays.includes(dow)) {
    return { status: "weekly_off", leaveRequestId: null, statusSource: "engine" };
  }
  if (input.holidayDates.has(input.workDate)) {
    return { status: "holiday", leaveRequestId: null, statusSource: "engine" };
  }

  if (input.approvedLeave) {
    const leave = input.approvedLeave;
    const isSingleDay = leave.startDate === leave.endDate;
    const half =
      isSingleDay && (leave.startHalfDay || leave.endHalfDay)
        ? leave.startHalfDay || leave.endHalfDay
        : leave.startDate === input.workDate && leave.startHalfDay
          ? leave.startHalfDay
          : leave.endDate === input.workDate && leave.endHalfDay
            ? leave.endHalfDay
            : null;
    if (half) {
      return {
        status: "half_day",
        leaveRequestId: leave.id,
        statusSource: "engine",
      };
    }
    return {
      status: "on_leave",
      leaveRequestId: leave.id,
      statusSource: "engine",
    };
  }

  if (!input.checkIn) {
    return { status: "on_leave", leaveRequestId: null, statusSource: "engine" };
  }

  const grace = input.shift?.lateMarkRule?.graceMinutes ?? 0;
  if (
    input.shift &&
    input.shift.lateMarkRule &&
    isLateAgainstShift(input.checkIn, input.shift.startTime, grace, input.timeZone ?? "UTC")
  ) {
    return { status: "late", leaveRequestId: null, statusSource: "engine" };
  }

  return { status: "present", leaveRequestId: null, statusSource: "engine" };
};

const eachDateInclusive = (startDate: string, endDate: string): string[] => {
  const out: string[] = [];
  const cursor = toDate(startDate);
  const end = toDate(endDate);
  while (cursor.getTime() <= end.getTime()) {
    out.push(dateKey(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
};

/** YYYY-MM-DD for "now" in an IANA timezone. */
export const todayInTimeZone = (timeZone: string, now: Date = new Date()) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);

/**
 * A working day with no check-in only counts as leave once it is over. Until then (today and
 * later) there is nothing to record unless leave, a holiday or a weekly off applies.
 */
export const isUnrecordedDay = (
  workDate: string,
  today: string,
  resolved: ResolveAttendanceResult,
) => workDate >= today && resolved.status === "on_leave" && resolved.leaveRequestId === null;

const approvedLeaveForDay = (leaves: DayEngineLeave[], workDate: string): DayEngineLeave | null =>
  leaves.find((leave) => leave.startDate <= workDate && leave.endDate >= workDate) ?? null;

/**
 * Recompute attendance rows for a membership over [startDate, endDate].
 * Skips locked records. Preserves check-in/out; sets status from the day engine.
 */
export const recomputeAttendanceRange = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    startDate: string;
    endDate: string;
  },
) => {
  const dates = eachDateInclusive(args.startDate, args.endDate);
  if (!dates.length) return;

  const [workingDays, holidayDates, defaultShift, memberRecord, leaves, existing, organization] =
    await Promise.all([
      workingDaysForOrg(db, args.organizationId),
      holidayDatesInRange(db, args.organizationId, args.startDate, args.endDate),
      db.shiftType.findFirst({
        where: { organizationId: args.organizationId, status: "active" },
        orderBy: { createdAt: "asc" },
        select: { id: true, startTime: true, endTime: true, lateMarkRule: true },
      }),
      db.membership.findUnique({
        where: { id: args.membershipId },
        select: {
          shiftTypeId: true,
          shiftType: { select: { id: true, startTime: true, endTime: true, lateMarkRule: true } },
        },
      }),
      db.leaveRequest.findMany({
        where: {
          organizationId: args.organizationId,
          membershipId: args.membershipId,
          status: "approved",
          startDate: { lte: toDate(args.endDate) },
          endDate: { gte: toDate(args.startDate) },
        },
        select: {
          id: true,
          startDate: true,
          endDate: true,
          startHalfDay: true,
          endHalfDay: true,
        },
      }),
      db.attendanceRecord.findMany({
        where: {
          organizationId: args.organizationId,
          membershipId: args.membershipId,
          workDate: { gte: toDate(args.startDate), lte: toDate(args.endDate) },
        },
      }),
      db.organization.findFirst({
        where: { id: args.organizationId },
        select: { timezone: true },
      }),
    ]);

  const timeZone = organization?.timezone?.trim() || "Asia/Kolkata";
  const today = todayInTimeZone(timeZone);
  const byDate = new Map(existing.map((row) => [dateKey(row.workDate), row]));
  const leaveRows: DayEngineLeave[] = leaves.map((row) => ({
    id: row.id,
    startDate: dateKey(row.startDate),
    endDate: dateKey(row.endDate),
    startHalfDay: row.startHalfDay,
    endHalfDay: row.endHalfDay,
  }));
  const shift = memberRecord?.shiftType ?? defaultShift;
  const shiftInfo: DayEngineShift | null = shift
    ? {
        id: shift.id,
        startTime: shift.startTime,
        endTime: shift.endTime,
        lateMarkRule: parseLateMarkRule(shift.lateMarkRule),
      }
    : null;

  for (const workDate of dates) {
    const current = byDate.get(workDate);
    if (current?.locked) continue;

    const resolved = resolveAttendanceStatus({
      workDate,
      workingDays,
      holidayDates,
      approvedLeave: approvedLeaveForDay(leaveRows, workDate),
      checkIn: current?.checkIn ?? null,
      checkOut: current?.checkOut ?? null,
      shift: shiftInfo,
      timeZone,
    });

    if (isUnrecordedDay(workDate, today, resolved)) {
      if (
        current &&
        !current.checkIn &&
        current.statusSource !== "manual" &&
        current.statusSource !== "regularization"
      ) {
        await db.attendanceRecord.deleteMany({
          where: {
            id: current.id,
            checkIn: null,
            segments: { none: {} },
            regularizations: { none: {} },
            correctionHistory: { none: {} },
          },
        });
      }
      continue;
    }

    // Keep explicit manual/regularization status unless leave/holiday/weekly_off must win.
    const preserveManual =
      current &&
      (current.statusSource === "manual" || current.statusSource === "regularization") &&
      resolved.status !== "weekly_off" &&
      resolved.status !== "holiday" &&
      resolved.leaveRequestId === null;

    if (preserveManual) {
      if (current.leaveRequestId) {
        await db.attendanceRecord.update({
          where: { id: current.id },
          data: { leaveRequestId: null },
        });
      }
      continue;
    }

    if (current) {
      await db.attendanceRecord.update({
        where: { id: current.id },
        data: {
          status: resolved.status,
          leaveRequestId: resolved.leaveRequestId,
          statusSource: resolved.statusSource,
          shiftTypeId: shiftInfo?.id ?? current.shiftTypeId,
        },
      });
    } else {
      await db.attendanceRecord.create({
        data: {
          organizationId: args.organizationId,
          membershipId: args.membershipId,
          workDate: toDate(workDate),
          status: resolved.status,
          leaveRequestId: resolved.leaveRequestId,
          statusSource: resolved.statusSource,
          shiftTypeId: shiftInfo?.id ?? null,
        },
      });
    }
  }
};
