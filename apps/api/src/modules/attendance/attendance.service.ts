import { writeAuditLog } from "../../lib/audit.js";
import { endOfDayInTimeZone, startOfDayInTimeZone } from "../../lib/date-only.js";
import { employmentScope, listScope, type EmploymentPeriod } from "../../lib/employment-history.js";
import { HttpError } from "../../lib/http.js";
import { assertPayrollUnlockedForDates, type PayrollWriteContext } from "../../lib/payroll-lock.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  notifyAttendanceCorrected,
  notifyCompOffCredited,
  notifyMissedCheckoutSubmitted,
  notifyRegularizationDecision,
  notifyRegularizationSubmitted,
} from "../notifications/events/attendance.js";
import { consumeCompOffCredits } from "../leave/comp-off.service.js";
import { assertActiveMembership, assertMembershipInOrg } from "../leave/leave.service.js";
import { formatUnits, parseUnits } from "../leave/leave-units.js";
import { recomputeAttendanceRange, todayInTimeZone } from "./attendance-day-engine.js";
import { parentClocksFromSegments } from "./attendance-segments.js";
import { lockAttendanceMembership } from "./attendance-punch-lock.js";
import {
  ATTENDANCE_MESSAGES,
  ATTENDANCE_SOURCE_MISSED_CHECKOUT,
  ATTENDANCE_SOURCE_PUNCH,
  type AttendanceStatusValue,
  BIOMETRIC_CHECKOUT_REQUIRED,
  COMP_OFF_SOURCE,
  DEFAULT_REGULARIZATION_WINDOW_DAYS,
  isCorrectableDay,
  isOvernightShift,
} from "./attendance.constants.js";
import { withRequestIndex } from "../employees/request-index.js";
import { punchWorkDate } from "./biometric/biometric.service.js";

type Db = Prisma.TransactionClient | typeof prisma;

const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
const dateKey = (value: Date) => value.toISOString().slice(0, 10);
const addIsoDays = (isoDate: string, days: number) => {
  const date = toDate(isoDate);
  date.setUTCDate(date.getUTCDate() + days);
  return dateKey(date);
};
const nextIsoDate = (isoDate: string) => addIsoDays(isoDate, 1);

export const orgTimeZone = async (organizationId: string) => {
  const org = await prisma.organization.findFirst({
    where: { id: organizationId },
    select: { timezone: true },
  });
  return org?.timezone?.trim() || "Asia/Kolkata";
};

/** UTC instant for a wall-clock time on a work date in the organization timezone. */
const wallTimeToUtc = (workDate: string, time: string, timeZone: string) => {
  const [year, month, day] = workDate.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const utc = new Date(
    Date.UTC(year ?? 1970, (month ?? 1) - 1, day ?? 1, hour ?? 0, minute ?? 0, 0),
  );
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(utc);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  const zonedAsUtc = Date.UTC(
    read("year"),
    read("month") - 1,
    read("day"),
    read("hour"),
    read("minute"),
    read("second"),
  );
  return new Date(utc.getTime() - (zonedAsUtc - utc.getTime()));
};

/** The window closes at midnight in the organization's time zone, DEFAULT_REGULARIZATION_WINDOW_DAYS after the work date. */
const isWithinRegularizationWindow = (workDate: string, now: Date, timeZone: string) =>
  now <= wallTimeToUtc(addIsoDays(workDate, DEFAULT_REGULARIZATION_WINDOW_DAYS), "00:00", timeZone);

/** Calendar day the check-out falls on: the next day for an overnight shift. */
const missedCheckoutDate = (record: {
  workDate: Date;
  shiftType?: { startTime: string; endTime: string } | null;
}) => {
  const workDate = dateKey(record.workDate);
  return record.shiftType && isOvernightShift(record.shiftType.startTime, record.shiftType.endTime)
    ? nextIsoDate(workDate)
    : workDate;
};

/** When the shift ended; the end of the work day when no shift is assigned. */
const missedCheckoutShiftEnd = (
  record: { workDate: Date; shiftType?: { startTime: string; endTime: string } | null },
  timeZone: string,
) =>
  record.shiftType
    ? wallTimeToUtc(missedCheckoutDate(record), record.shiftType.endTime.slice(0, 5), timeZone)
    : endOfDayInTimeZone(dateKey(record.workDate), timeZone);

/** Last calendar day a missed check-out can still be fixed. */
const missedCheckoutFixBy = (workDate: string) =>
  addIsoDays(workDate, DEFAULT_REGULARIZATION_WINDOW_DAYS - 1);

const isActiveOvernightShift = (
  workDate: string,
  shiftType: { startTime: string; endTime: string } | null | undefined,
  timeZone: string,
  now: Date,
) => {
  if (!shiftType || !isOvernightShift(shiftType.startTime, shiftType.endTime)) {
    return false;
  }
  const shiftEndInstant = wallTimeToUtc(
    nextIsoDate(workDate),
    shiftType.endTime.slice(0, 5),
    timeZone,
  );
  return now < shiftEndInstant;
};

type MissedCheckoutCandidate = {
  id: string;
  organizationId: string;
  membershipId: string;
  workDate: Date;
  status: string;
  leaveRequestId: string | null;
  checkIn: Date | null;
  checkOut: Date | null;
  locked: boolean;
  shiftType?: { startTime: string; endTime: string } | null;
  segments: Array<{ id: string; checkIn: Date; checkOut: Date | null }>;
  regularizations: Array<{ id: string }>;
};

const findOpenTargetSegment = (record: {
  checkIn: Date | null;
  checkOut: Date | null;
  segments: Array<{ id: string; checkIn: Date; checkOut: Date | null }>;
}) => {
  const openSegments = record.segments.filter((segment) => segment.checkOut === null);
  if (openSegments.length > 0) {
    return {
      kind: "segment" as const,
      segment: openSegments[openSegments.length - 1]!,
      checkIn: openSegments[openSegments.length - 1]!.checkIn,
    };
  }
  if (record.segments.length === 0 && record.checkIn && !record.checkOut) {
    return {
      kind: "legacy" as const,
      segment: null,
      checkIn: record.checkIn,
    };
  }
  return null;
};

const checkMissedCheckoutEligibility = async (
  db: Db,
  record: MissedCheckoutCandidate,
  ctx: { today: string; timeZone: string; now: Date },
): Promise<
  | { ok: true; openTarget: NonNullable<ReturnType<typeof findOpenTargetSegment>> }
  | { ok: false; message: string }
> => {
  const workDate = dateKey(record.workDate);
  if (workDate >= ctx.today) {
    return { ok: false, message: "Only previous working days can have a missed check-out." };
  }
  if (record.locked) {
    return { ok: false, message: ATTENDANCE_MESSAGES.recordLocked };
  }
  if (!isCorrectableDay(record)) {
    return { ok: false, message: ATTENDANCE_MESSAGES.regularizationNotNeeded };
  }
  if (record.regularizations.length > 0) {
    return { ok: false, message: "A pending regularization already exists for this day." };
  }
  const openTarget = findOpenTargetSegment(record);
  if (!openTarget) {
    return { ok: false, message: "This attendance record has no open check-in to close." };
  }
  if (!isWithinRegularizationWindow(workDate, ctx.now, ctx.timeZone)) {
    return { ok: false, message: ATTENDANCE_MESSAGES.regularizationWindowClosed };
  }
  if (isActiveOvernightShift(workDate, record.shiftType, ctx.timeZone, ctx.now)) {
    return { ok: false, message: "Your overnight shift is still in progress." };
  }
  try {
    await assertPayrollUnlockedForDates(db, record.organizationId, workDate, workDate, {
      feature: "attendance",
    });
  } catch (err) {
    if (err instanceof HttpError) {
      return { ok: false, message: err.message };
    }
    throw err;
  }
  return { ok: true, openTarget };
};

type MissedCheckoutShift = { workDate: Date; shiftType?: Parameters<typeof punchWorkDate>[2] };

/** From the start of the work date to the end of the day the check-out falls on. */
const shiftPunchRange = (record: MissedCheckoutShift, timeZone: string) => ({
  gte: startOfDayInTimeZone(dateKey(record.workDate), timeZone),
  lte: endOfDayInTimeZone(missedCheckoutDate(record), timeZone),
});

/** Same rule as device pairing: early-morning punches belong to the previous night. */
const belongsToShift = (record: MissedCheckoutShift, timeZone: string) => {
  const workDate = dateKey(record.workDate);
  const overnight = missedCheckoutDate(record) !== workDate;
  return (punch: { punchedAt: Date }) =>
    !overnight || punchWorkDate(punch.punchedAt, timeZone, record.shiftType ?? null) === workDate;
};

/**
 * Whether the readers the employee punched on during this shift have uploaded punches past its end,
 * and none of the shift's punches after the open check-in is still unprocessed.
 * Heartbeats do not move `lastPunchAt`; only attendance uploads do.
 */
const biometricShiftReady = async (args: {
  organizationId: string;
  membershipId: string;
  deviceUserIds: string[];
  record: MissedCheckoutShift;
  checkIn: Date;
  timeZone: string;
}) => {
  const punches = (
    await prisma.biometricPunch.findMany({
      where: {
        organizationId: args.organizationId,
        // New punches are stored before they are matched, so look them up by device user ID too.
        OR: [{ membershipId: args.membershipId }, { deviceUserId: { in: args.deviceUserIds } }],
        punchedAt: shiftPunchRange(args.record, args.timeZone),
      },
      select: { deviceId: true, punchedAt: true, status: true },
    })
  ).filter(belongsToShift(args.record, args.timeZone));
  if (punches.some((punch) => punch.status === "pending" && punch.punchedAt > args.checkIn)) {
    return false;
  }
  const readers = await prisma.biometricDevice.findMany({
    where: {
      organizationId: args.organizationId,
      id: { in: [...new Set(punches.map((punch) => punch.deviceId))] },
      status: { not: "disabled" },
    },
    select: { lastPunchAt: true },
  });
  const shiftEnd = missedCheckoutShiftEnd(args.record, args.timeZone);
  return readers.every((reader) => reader.lastPunchAt && reader.lastPunchAt >= shiftEnd);
};

export const getOldestMissedCheckout = async (args: {
  organizationId: string;
  membershipId: string;
}) => {
  const timeZone = await orgTimeZone(args.organizationId);
  const now = new Date();
  const today = todayInTimeZone(timeZone, now);
  const candidates = await prisma.attendanceRecord.findMany({
    where: {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      workDate: { lt: toDate(today) },
      locked: false,
      leaveRequestId: null,
      status: { notIn: ["holiday", "weekly_off"] },
      OR: [{ checkOut: null, checkIn: { not: null } }, { segments: { some: { checkOut: null } } }],
    },
    include: {
      ...recordInclude,
      regularizations: {
        where: { status: "pending" },
        select: { id: true },
      },
    },
    orderBy: [{ workDate: "asc" }, { id: "asc" }],
  });

  const eligible: Array<{
    record: (typeof candidates)[number];
    openCheckIn: Date;
  }> = [];

  // Loaded once, only if a biometric day needs it.
  let deviceUserIds: string[] | undefined;

  for (const candidate of candidates) {
    const check = await checkMissedCheckoutEligibility(prisma, candidate, {
      today,
      timeZone,
      now,
    });
    if (!check.ok) continue;
    const openSource =
      check.openTarget.kind === "segment"
        ? candidate.segments.find((segment) => segment.id === check.openTarget.segment?.id)?.source
        : candidate.statusSource;
    if (openSource === "biometric") {
      deviceUserIds ??= (
        await prisma.biometricUserMapping.findMany({
          where: { organizationId: args.organizationId, membershipId: args.membershipId },
          select: { deviceUserId: true },
        })
      ).map((row) => row.deviceUserId);
      // The real check-out may still be on a reader that has not uploaded punches past the shift end, or waiting to be processed.
      const ready = await biometricShiftReady({
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        deviceUserIds,
        record: candidate,
        checkIn: check.openTarget.checkIn,
        timeZone,
      });
      if (!ready) continue;
    }
    eligible.push({ record: candidate, openCheckIn: check.openTarget.checkIn });
  }

  if (!eligible.length) {
    return null;
  }

  const oldest = eligible[0]!.record;
  const oldestWorkDate = dateKey(oldest.workDate);
  const punches = (
    await prisma.biometricPunch.findMany({
      where: {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        punchedAt: shiftPunchRange(oldest, timeZone),
      },
      select: { punchedAt: true, status: true },
      orderBy: { punchedAt: "asc" },
    })
  ).filter(belongsToShift(oldest, timeZone));

  return {
    record: oldest,
    openCheckIn: eligible[0]!.openCheckIn,
    punches,
    remainingCount: eligible.length,
    fixBy: missedCheckoutFixBy(oldestWorkDate),
    timeZone,
    today,
  };
};

export const submitMissedCheckout = async (args: {
  organizationId: string;
  membershipId: string;
  actorUserId: string;
  actorName: string;
  attendanceRecordId: string;
  checkOut: string;
  reason?: string | null;
}) => {
  const normalizedReason = args.reason?.trim() || null;
  await assertActiveMembership(prisma, args.organizationId, args.membershipId);
  const timeZone = await orgTimeZone(args.organizationId);
  const now = new Date();
  const today = todayInTimeZone(timeZone, now);
  const checkOutDate = new Date(args.checkOut);
  if (Number.isNaN(checkOutDate.getTime())) {
    throw new HttpError(400, "Enter a valid check-out date and time.");
  }
  if (checkOutDate.getTime() > now.getTime()) {
    throw new HttpError(400, "Check-out cannot be in the future.");
  }

  const workDate = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`
      SELECT id FROM hrms_ce_attendance_records
      WHERE id = ${args.attendanceRecordId} AND organizationId = ${args.organizationId}
      FOR UPDATE
    `;
    const record = await tx.attendanceRecord.findFirst({
      where: { id: args.attendanceRecordId, organizationId: args.organizationId },
      include: {
        segments: { orderBy: { checkIn: "asc" } },
        shiftType: { select: { id: true, startTime: true, endTime: true } },
        regularizations: { where: { status: "pending" }, select: { id: true } },
      },
    });
    if (!record) {
      throw new HttpError(404, ATTENDANCE_MESSAGES.recordNotFound);
    }
    if (record.membershipId !== args.membershipId) {
      throw new HttpError(403, "You can only submit a missed check-out for your own attendance.");
    }

    const eligibility = await checkMissedCheckoutEligibility(tx, record, {
      today,
      timeZone,
      now,
    });
    if (!eligibility.ok) {
      throw new HttpError(409, eligibility.message);
    }

    const recordWorkDate = dateKey(record.workDate);
    if (checkOutDate.getTime() <= eligibility.openTarget.checkIn.getTime()) {
      throw new HttpError(400, "Check-out must be after check-in.");
    }
    const isOvernight = Boolean(
      record.shiftType &&
      isOvernightShift(
        record.shiftType.startTime.slice(0, 5),
        record.shiftType.endTime.slice(0, 5),
      ),
    );
    const expectedCheckOutDate = isOvernight ? nextIsoDate(recordWorkDate) : recordWorkDate;
    const checkOutLocalDate = todayInTimeZone(timeZone, checkOutDate);
    if (checkOutLocalDate !== expectedCheckOutDate) {
      throw new HttpError(
        400,
        isOvernight
          ? "Check-out must be on the following calendar day for your overnight shift."
          : "Check-out must be on the original work date.",
      );
    }

    const before = {
      checkIn: record.checkIn?.toISOString() ?? null,
      checkOut: record.checkOut?.toISOString() ?? null,
      status: record.status,
      workDate: recordWorkDate,
    };

    if (eligibility.openTarget.kind === "segment") {
      const updated = await tx.attendanceSegment.updateMany({
        where: {
          id: eligibility.openTarget.segment.id,
          attendanceRecordId: record.id,
          checkOut: null,
        },
        data: {
          checkOut: checkOutDate,
          organizationId: record.organizationId,
        },
      });
      if (updated.count === 0) {
        throw new HttpError(409, "This missed check-out has already been submitted.");
      }
    } else {
      await tx.attendanceSegment.create({
        data: {
          organizationId: args.organizationId,
          attendanceRecordId: record.id,
          checkIn: eligibility.openTarget.checkIn,
          checkOut: checkOutDate,
          source: "web",
        },
      });
    }

    const segments = await tx.attendanceSegment.findMany({
      where: { attendanceRecordId: record.id },
      orderBy: { checkIn: "asc" },
    });
    const clocks = parentClocksFromSegments(segments);
    const updatedRecord = await tx.attendanceRecord.update({
      where: { id: record.id },
      data: {
        checkIn: clocks.checkIn,
        checkOut: clocks.checkOut,
      },
    });

    const after = {
      checkIn: updatedRecord.checkIn?.toISOString() ?? null,
      checkOut: updatedRecord.checkOut?.toISOString() ?? null,
      status: updatedRecord.status,
      workDate: recordWorkDate,
    };

    await writeCorrectionHistory(tx, {
      organizationId: args.organizationId,
      membershipId: record.membershipId,
      attendanceRecordId: record.id,
      before,
      after,
      changedFields: ["checkOut"],
      reason: normalizedReason,
      actorUserId: args.actorUserId,
      actorName: args.actorName,
      source: ATTENDANCE_SOURCE_MISSED_CHECKOUT,
    });

    await writeAuditLog(tx, {
      organizationId: args.organizationId,
      actorUserId: args.actorUserId,
      actorName: args.actorName,
      actorType: "USER",
      action: "UPDATE",
      entityType: "attendance_record",
      entityId: record.id,
      feature: "attendance",
      description: `Submitted missed check-out for ${recordWorkDate}.`,
      changedFields: ["checkOut"],
      previousValues: { checkOut: before.checkOut },
      updatedValues: { checkOut: after.checkOut },
      metadata: {
        membershipId: args.membershipId,
        workDate: recordWorkDate,
        previousCheckOut: before.checkOut,
        checkOut: checkOutDate.toISOString(),
        reason: normalizedReason,
        source: ATTENDANCE_SOURCE_MISSED_CHECKOUT,
      },
    });

    return recordWorkDate;
  });

  await recomputeAttendanceRange(prisma, {
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    startDate: workDate,
    endDate: workDate,
  });

  await notifyMissedCheckoutSubmitted({
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    attendanceRecordId: args.attendanceRecordId,
    workDate,
    checkOut: checkOutDate,
    timeZone,
    reason: normalizedReason,
    actorName: args.actorName,
  });

  const record = await prisma.attendanceRecord.findFirstOrThrow({
    where: { id: args.attendanceRecordId, organizationId: args.organizationId },
    include: recordInclude,
  });
  return { record, timeZone, today };
};

const recordInclude = {
  segments: {
    select: { id: true, checkIn: true, checkOut: true, source: true },
    orderBy: { checkIn: "asc" as const },
  },
  shiftType: { select: { id: true, name: true, code: true, startTime: true, endTime: true } },
  membership: {
    select: {
      id: true,
      employeeNumber: true,
      departmentId: true,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  },
} as const;

const regInclude = {
  record: {
    select: {
      id: true,
      workDate: true,
      status: true,
      checkIn: true,
      checkOut: true,
    },
  },
  membership: {
    select: {
      id: true,
      employeeNumber: true,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  },
} as const;

const payrollCtx = (ctx?: PayrollWriteContext): PayrollWriteContext => ({
  ...ctx,
  feature: "attendance",
});

/** A manual in/out pair replaces the day's sessions so corrected hours match what was entered. */
const replaceSegmentsFromPair = async (
  db: Db,
  args: {
    organizationId: string;
    attendanceRecordId: string;
    checkIn: Date | null;
    checkOut: Date | null;
  },
) => {
  await db.attendanceSegment.deleteMany({
    where: {
      organizationId: args.organizationId,
      attendanceRecordId: args.attendanceRecordId,
    },
  });
  if (!args.checkIn) return;
  await db.attendanceSegment.create({
    data: {
      organizationId: args.organizationId,
      attendanceRecordId: args.attendanceRecordId,
      checkIn: args.checkIn,
      checkOut: args.checkOut,
    },
  });
};

type AttendanceListInput = {
  organizationId: string;
  membershipIds?: string[] | null;
  departmentId?: string;
  from?: string;
  to?: string;
  status?: AttendanceStatusValue | "absent";
  shiftTypeId?: string;
  search?: string;
  includeStatusCounts?: boolean;
  sortBy?: "first_check_in";
  /** Earlier employments of the one person listed. */
  earlier?: EmploymentPeriod[];
  skip: number;
  take: number;
};

const beforeDay = (before: Date) => ({ workDate: { lt: before } });

export const listRecords = async (args: AttendanceListInput) => {
  const searchTerms = args.search?.trim().split(/\s+/).filter(Boolean).slice(0, 6) ?? [];
  const scope: Prisma.AttendanceRecordWhereInput = {
    ...listScope(
      { ...args, membershipIds: args.membershipIds === null ? null : (args.membershipIds ?? []) },
      beforeDay,
    ),
    ...(args.shiftTypeId ? { shiftTypeId: args.shiftTypeId } : {}),
    ...(args.from || args.to
      ? {
          workDate: {
            ...(args.from ? { gte: toDate(args.from) } : {}),
            ...(args.to ? { lte: toDate(args.to) } : {}),
          },
        }
      : {}),
    ...(args.departmentId || searchTerms.length
      ? {
          membership: {
            organizationId: args.organizationId,
            departmentId: args.departmentId,
            AND: searchTerms.map((contains) => ({
              OR: [
                { employeeNumber: { contains } },
                { user: { firstName: { contains } } },
                { user: { lastName: { contains } } },
                { user: { email: { contains } } },
              ],
            })),
          },
        }
      : {}),
  };
  const where = args.status ? { ...scope, status: args.status } : scope;

  const [total, rows, statusCounts] = await Promise.all([
    prisma.attendanceRecord.count({ where }),
    // One person has one record a day, so their history needs no check-in order.
    args.sortBy === "first_check_in" && !args.earlier?.length
      ? listFirstCheckInPage(args, searchTerms, where)
      : prisma.attendanceRecord.findMany({
          where,
          include: recordInclude,
          orderBy: [{ workDate: "desc" }, { membershipId: "asc" }],
          skip: args.skip,
          take: args.take,
        }),
    args.includeStatusCounts ? summarizeAttendanceStatuses(scope) : undefined,
  ]);

  return { total, rows, statusCounts };
};

const listFirstCheckInPage = async (
  input: AttendanceListInput,
  searchTerms: string[],
  where: Prisma.AttendanceRecordWhereInput,
) => {
  if (input.membershipIds !== null && !input.membershipIds?.length) return [];

  const filters = [Prisma.sql`a.organizationId = ${input.organizationId}`];
  if (input.membershipIds) {
    filters.push(Prisma.sql`a.membershipId IN (${Prisma.join(input.membershipIds)})`);
  }
  if (input.from) filters.push(Prisma.sql`a.workDate >= ${input.from}`);
  if (input.to) filters.push(Prisma.sql`a.workDate <= ${input.to}`);
  if (input.status) filters.push(Prisma.sql`a.status = ${input.status}`);
  if (input.shiftTypeId) filters.push(Prisma.sql`a.shiftTypeId = ${input.shiftTypeId}`);
  if (input.departmentId) filters.push(Prisma.sql`m.departmentId = ${input.departmentId}`);
  for (const searchTerm of searchTerms) {
    const term = `%${searchTerm}%`;
    filters.push(Prisma.sql`(
      m.employeeNumber LIKE ${term} OR u.firstName LIKE ${term}
      OR u.lastName LIKE ${term} OR u.email LIKE ${term}
    )`);
  }

  const joinMembership =
    input.departmentId || searchTerms.length
      ? Prisma.sql`JOIN hrms_ce_memberships m
          ON m.id = a.membershipId AND m.organizationId = a.organizationId`
      : Prisma.empty;
  const joinUser = searchTerms.length
    ? Prisma.sql`JOIN hrms_ce_users u ON u.id = m.userId`
    : Prisma.empty;
  const limit = Prisma.raw(String(input.take));
  const offset = Prisma.raw(String(input.skip));

  // Newest day first; within a day, earliest check-in first (no check-in sorts as midnight).
  const page = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT a.id
    FROM hrms_ce_attendance_records a
    ${joinMembership}
    ${joinUser}
    WHERE ${Prisma.join(filters, " AND ")}
    ORDER BY a.workDate DESC, COALESCE(a.checkIn, a.workDate) ASC, a.membershipId ASC, a.id ASC
    LIMIT ${limit} OFFSET ${offset}
  `);
  const ids = page.map((record) => record.id);
  if (!ids.length) return [];
  const records = await prisma.attendanceRecord.findMany({
    where: { ...where, id: { in: ids } },
    include: recordInclude,
  });
  const recordsById = new Map(records.map((record) => [record.id, record]));
  return ids.flatMap((id) => {
    const record = recordsById.get(id);
    return record ? [record] : [];
  });
};

const summarizeAttendanceStatuses = async (scope: Prisma.AttendanceRecordWhereInput) => {
  const [groups, notCheckedIn] = await Promise.all([
    prisma.attendanceRecord.groupBy({
      by: ["status"],
      where: { ...scope, status: { in: ["present", "half_day", "on_leave"] } },
      _count: { _all: true },
    }),
    prisma.attendanceRecord.count({
      where: { ...scope, checkIn: null, status: { not: "on_leave" } },
    }),
  ]);
  const counts = new Map(groups.map((group) => [group.status, group._count._all]));
  return {
    present: counts.get("present") ?? 0,
    half_day: counts.get("half_day") ?? 0,
    on_leave: counts.get("on_leave") ?? 0,
    not_checked_in: notCheckedIn,
  };
};

export const listRecordsForExport = (args: {
  organizationId: string;
  membershipIds?: string[] | null;
  from?: string;
  to?: string;
  earlier?: EmploymentPeriod[];
}) => {
  return prisma.attendanceRecord.findMany({
    where: {
      ...listScope(
        { ...args, membershipIds: args.membershipIds === null ? null : (args.membershipIds ?? []) },
        beforeDay,
      ),
      ...(args.from || args.to
        ? {
            workDate: {
              ...(args.from ? { gte: toDate(args.from) } : {}),
              ...(args.to ? { lte: toDate(args.to) } : {}),
            },
          }
        : {}),
    },
    include: recordInclude,
    orderBy: [{ workDate: "asc" }, { membershipId: "asc" }],
    take: 10_000,
  });
};

export const punchToday = async (args: {
  organizationId: string;
  membershipId: string;
  action?: string;
  payroll?: PayrollWriteContext;
}) => {
  await assertActiveMembership(prisma, args.organizationId, args.membershipId);
  const now = new Date();
  const workDate = todayInTimeZone(await orgTimeZone(args.organizationId), now);
  const recordId = await prisma.$transaction(async (tx) => {
    await lockAttendanceMembership(tx, args.organizationId, args.membershipId);
    await assertPayrollUnlockedForDates(
      tx,
      args.organizationId,
      workDate,
      workDate,
      payrollCtx(args.payroll),
    );
    const existing = await tx.attendanceRecord.findUnique({
      where: {
        membershipId_workDate: { membershipId: args.membershipId, workDate: toDate(workDate) },
      },
      include: { segments: { orderBy: { checkIn: "asc" } } },
    });
    if (existing && existing.organizationId !== args.organizationId) {
      throw new HttpError(404, ATTENDANCE_MESSAGES.recordNotFound);
    }

    const storedOpen = existing?.segments.find((segment) => segment.checkOut === null) ?? null;
    const legacyOpen =
      !storedOpen &&
      existing &&
      existing.segments.length === 0 &&
      existing.checkIn &&
      !existing.checkOut
        ? existing
        : null;
    const open = Boolean(storedOpen || legacyOpen);

    if (args.action === "check_in" && open) {
      throw new HttpError(409, "You are already checked in.");
    }
    if (args.action === "check_out" && !open) {
      throw new HttpError(
        409,
        existing?.checkIn
          ? "Check in before checking out again."
          : "You must check in first before checking out.",
      );
    }
    if (open && (storedOpen?.source ?? legacyOpen?.statusSource) === "biometric") {
      throw new HttpError(409, BIOMETRIC_CHECKOUT_REQUIRED);
    }
    if (existing?.locked) {
      throw new HttpError(409, ATTENDANCE_MESSAGES.recordLocked);
    }

    if (!existing) {
      const member = await tx.membership.findUnique({
        where: { id: args.membershipId },
        select: { shiftTypeId: true },
      });
      const shiftTypeId =
        member?.shiftTypeId ??
        (
          await tx.shiftType.findFirst({
            where: { organizationId: args.organizationId, status: "active" },
            orderBy: { createdAt: "asc" },
            select: { id: true },
          })
        )?.id ??
        null;
      const created = await tx.attendanceRecord.create({
        data: {
          organizationId: args.organizationId,
          membershipId: args.membershipId,
          workDate: toDate(workDate),
          shiftTypeId,
          checkIn: now,
          status: "present",
          statusSource: ATTENDANCE_SOURCE_PUNCH,
          segments: {
            create: { organizationId: args.organizationId, checkIn: now, source: "web" },
          },
        },
      });
      return created.id;
    }

    if (open && storedOpen) {
      const closed = await tx.attendanceSegment.updateMany({
        where: { id: storedOpen.id, organizationId: args.organizationId, checkOut: null },
        data: { checkOut: now },
      });
      if (!closed.count) throw new HttpError(409, "This check-in has already been closed.");
    } else if (open && legacyOpen?.checkIn) {
      await tx.attendanceSegment.create({
        data: {
          organizationId: args.organizationId,
          attendanceRecordId: existing.id,
          checkIn: legacyOpen.checkIn,
          checkOut: now,
          source: "web",
        },
      });
    } else {
      await tx.attendanceSegment.create({
        data: {
          organizationId: args.organizationId,
          attendanceRecordId: existing.id,
          checkIn: now,
          source: "web",
        },
      });
    }

    const segments = await tx.attendanceSegment.findMany({
      where: { attendanceRecordId: existing.id, organizationId: args.organizationId },
      orderBy: { checkIn: "asc" },
    });
    const clocks = parentClocksFromSegments(segments);
    await tx.attendanceRecord.update({
      where: { id: existing.id },
      data: { ...clocks, statusSource: ATTENDANCE_SOURCE_PUNCH },
    });
    return existing.id;
  });

  await recomputeAttendanceRange(prisma, {
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    startDate: workDate,
    endDate: workDate,
  });
  return prisma.attendanceRecord.findFirstOrThrow({
    where: { id: recordId, organizationId: args.organizationId },
    include: recordInclude,
  });
};

export const createRegularization = withRequestIndex(
  "regularization",
  async (args: {
    organizationId: string;
    membershipId: string;
    actorUserId: string;
    actorName: string | null;
    attendanceRecordId?: string;
    workDate?: string;
    proposedCheckIn?: string | null;
    proposedCheckOut?: string | null;
    proposedStatus?: string | null;
    reason: string;
    payroll?: PayrollWriteContext;
    autoApproveSelf?: boolean;
  }) => {
    await assertActiveMembership(prisma, args.organizationId, args.membershipId);
    const existing = args.attendanceRecordId
      ? await prisma.attendanceRecord.findFirst({
          where: { id: args.attendanceRecordId, organizationId: args.organizationId },
        })
      : null;
    if (args.attendanceRecordId && !existing) {
      throw new HttpError(404, ATTENDANCE_MESSAGES.recordNotFound);
    }
    if (existing && existing.membershipId !== args.membershipId) {
      throw new HttpError(403, "You can only regularize your own attendance.");
    }
    const workDate = existing ? dateKey(existing.workDate) : args.workDate!;

    const organization = await prisma.organization.findFirst({
      where: { id: args.organizationId },
      select: { timezone: true },
    });
    if (workDate > todayInTimeZone(organization?.timezone?.trim() || "Asia/Kolkata")) {
      throw new HttpError(400, ATTENDANCE_MESSAGES.regularizationFutureDate);
    }
    const windowEnd = new Date(`${workDate}T00:00:00.000Z`);
    windowEnd.setUTCDate(windowEnd.getUTCDate() + DEFAULT_REGULARIZATION_WINDOW_DAYS);
    if (new Date() > windowEnd) {
      throw new HttpError(409, ATTENDANCE_MESSAGES.regularizationWindowClosed);
    }
    await assertPayrollUnlockedForDates(
      prisma,
      args.organizationId,
      workDate,
      workDate,
      payrollCtx(args.payroll),
    );

    const recordKey = {
      membershipId_workDate: { membershipId: args.membershipId, workDate: toDate(workDate) },
    };
    let record = existing ?? (await prisma.attendanceRecord.findUnique({ where: recordKey }));
    if (!record) {
      await recomputeAttendanceRange(prisma, {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        startDate: workDate,
        endDate: workDate,
      });
      record = await prisma.attendanceRecord.findUnique({ where: recordKey });
    }
    if (!record) {
      // Today with no check-in yet: the engine keeps no row, so make one to hang the request on.
      record = await prisma.attendanceRecord.upsert({
        where: recordKey,
        create: {
          organizationId: args.organizationId,
          membershipId: args.membershipId,
          workDate: toDate(workDate),
          status: "on_leave",
          statusSource: "engine",
        },
        update: {},
      });
    }
    if (!isCorrectableDay(record)) {
      throw new HttpError(409, ATTENDANCE_MESSAGES.regularizationNotNeeded);
    }

    const pending = await prisma.attendanceRegularizationRequest.findFirst({
      where: {
        organizationId: args.organizationId,
        attendanceRecordId: record.id,
        status: "pending",
      },
    });
    if (pending) {
      throw new HttpError(409, "A pending regularization already exists for this day.");
    }

    const row = await prisma.attendanceRegularizationRequest.create({
      data: {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        attendanceRecordId: record.id,
        proposedCheckIn: args.proposedCheckIn ? new Date(args.proposedCheckIn) : null,
        proposedCheckOut: args.proposedCheckOut ? new Date(args.proposedCheckOut) : null,
        proposedStatus:
          args.proposedStatus as Prisma.AttendanceRegularizationRequestCreateInput["proposedStatus"],
        reason: args.reason,
      },
      include: regInclude,
    });

    await writeAuditLog(prisma, {
      organizationId: args.organizationId,
      actorUserId: args.actorUserId,
      actorName: args.actorName,
      action: "CREATE",
      entityType: "attendance_regularization",
      entityId: row.id,
      feature: "attendance",
      description: `Submitted attendance regularization for ${workDate}.`,
      metadata: { attendanceRecordId: record.id, workDate },
    });

    if (args.autoApproveSelf) {
      return decideRegularization({
        organizationId: args.organizationId,
        regularizationId: row.id,
        approverMembershipId: args.membershipId,
        approverUserId: args.actorUserId,
        approverName: args.actorName ?? "Superadmin",
        decision: "approve",
        decisionNote: "Auto-approved",
        payroll: args.payroll,
      });
    }

    await notifyRegularizationSubmitted(row);

    return row;
  },
);

const writeCorrectionHistory = async (
  tx: Db,
  args: {
    organizationId: string;
    membershipId: string;
    attendanceRecordId: string;
    before: Record<string, unknown>;
    after: Record<string, unknown>;
    changedFields: string[];
    reason: string | null;
    actorUserId: string | null;
    actorName: string;
    source: string;
  },
) => {
  await tx.attendanceCorrectionHistory.create({
    data: {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      attendanceRecordId: args.attendanceRecordId,
      beforeValues: args.before as Prisma.InputJsonValue,
      afterValues: args.after as Prisma.InputJsonValue,
      changedFields: args.changedFields,
      reason: args.reason,
      actorUserId: args.actorUserId,
      actorName: args.actorName,
      source: args.source,
    },
  });
};

export const decideRegularization = withRequestIndex(
  "regularization",
  async (args: {
    organizationId: string;
    regularizationId: string;
    approverMembershipId: string | null;
    approverUserId: string;
    approverName: string;
    decision: "approve" | "reject";
    decisionNote?: string | null;
    payroll?: PayrollWriteContext;
  }) =>
    prisma
      .$transaction(async (tx) => {
        const reg = await tx.attendanceRegularizationRequest.findFirst({
          where: { id: args.regularizationId, organizationId: args.organizationId },
          include: { record: true },
        });
        if (!reg) {
          throw new HttpError(404, ATTENDANCE_MESSAGES.regularizationNotFound);
        }
        if (reg.status !== "pending") {
          throw new HttpError(409, ATTENDANCE_MESSAGES.regularizationNotPending);
        }

        const workDate = dateKey(reg.record.workDate);
        await assertPayrollUnlockedForDates(
          tx,
          args.organizationId,
          workDate,
          workDate,
          payrollCtx(args.payroll),
        );

        if (args.decision === "reject") {
          return tx.attendanceRegularizationRequest.update({
            where: { id: reg.id },
            data: {
              status: "rejected",
              approvedByMembershipId: args.approverMembershipId,
              approvedAt: new Date(),
              decisionNote: args.decisionNote ?? null,
            },
            include: regInclude,
          });
        }

        if (reg.record.locked) {
          throw new HttpError(409, ATTENDANCE_MESSAGES.recordLocked);
        }
        if (!isCorrectableDay(reg.record)) {
          throw new HttpError(409, ATTENDANCE_MESSAGES.regularizationNotNeeded);
        }

        const before = {
          checkIn: reg.record.checkIn?.toISOString() ?? null,
          checkOut: reg.record.checkOut?.toISOString() ?? null,
          status: reg.record.status,
        };
        const data: Prisma.AttendanceRecordUpdateInput = {};
        const changed: string[] = [];
        if (reg.proposedCheckIn !== null && reg.proposedCheckIn !== undefined) {
          data.checkIn = reg.proposedCheckIn;
          changed.push("checkIn");
        }
        if (reg.proposedCheckOut !== null && reg.proposedCheckOut !== undefined) {
          data.checkOut = reg.proposedCheckOut;
          changed.push("checkOut");
        }
        if (reg.proposedStatus) {
          data.status = reg.proposedStatus;
          changed.push("status");
        }

        const updatedRecord = await tx.attendanceRecord.update({
          where: { id: reg.record.id },
          // Without a proposed status the corrected times decide it, like a real punch would.
          data: {
            ...data,
            statusSource: reg.proposedStatus ? "regularization" : ATTENDANCE_SOURCE_PUNCH,
          },
        });
        if (changed.includes("checkIn") || changed.includes("checkOut")) {
          await replaceSegmentsFromPair(tx, {
            organizationId: args.organizationId,
            attendanceRecordId: updatedRecord.id,
            checkIn: updatedRecord.checkIn,
            checkOut: updatedRecord.checkOut,
          });
        }

        const after = {
          checkIn: updatedRecord.checkIn?.toISOString() ?? null,
          checkOut: updatedRecord.checkOut?.toISOString() ?? null,
          status: updatedRecord.status,
        };

        await writeCorrectionHistory(tx, {
          organizationId: args.organizationId,
          membershipId: reg.membershipId,
          attendanceRecordId: reg.record.id,
          before,
          after,
          changedFields: changed,
          reason: reg.reason,
          actorUserId: args.approverUserId,
          actorName: args.approverName,
          source: "regularization",
        });

        await writeAuditLog(tx, {
          organizationId: args.organizationId,
          actorUserId: args.approverUserId,
          actorName: args.approverName,
          action: "UPDATE",
          entityType: "attendance_record",
          entityId: reg.record.id,
          feature: "attendance",
          description: "Applied approved attendance regularization.",
          metadata: { regularizationId: reg.id, changedFields: changed },
        });

        await tx.attendanceRegularizationRequest.update({
          where: { id: reg.id },
          data: {
            status: "approved",
            approvedByMembershipId: args.approverMembershipId,
            approvedAt: new Date(),
            decisionNote: args.decisionNote ?? null,
          },
        });

        return tx.attendanceRegularizationRequest.findFirstOrThrow({
          where: { id: reg.id },
          include: regInclude,
        });
      })
      .then(async (decided) => {
        if (args.decision === "approve" && decided.record?.workDate) {
          const workDate = dateKey(decided.record.workDate);
          await recomputeAttendanceRange(prisma, {
            organizationId: args.organizationId,
            membershipId: decided.membershipId,
            startDate: workDate,
            endDate: workDate,
          });
        }
        await notifyRegularizationDecision(
          decided,
          { membershipId: args.approverMembershipId, name: args.approverName },
          args.decisionNote,
        );
        return decided;
      }),
);

const assertNoSegmentOverlap = (
  segments: Array<{ id: string; checkIn: Date; checkOut: Date | null }>,
  targetSegmentId: string,
  nextIn: Date,
  nextOut: Date | null,
) => {
  const nIn = nextIn.getTime();
  const nOut = nextOut ? nextOut.getTime() : Number.POSITIVE_INFINITY;
  for (const seg of segments) {
    if (seg.id === targetSegmentId) continue;
    const sIn = seg.checkIn.getTime();
    const sOut = seg.checkOut ? seg.checkOut.getTime() : Number.POSITIVE_INFINITY;
    if (nIn < sOut && sIn < nOut) {
      throw new HttpError(
        400,
        "Updated session times cannot overlap another work session on the same day.",
      );
    }
  }
};

export const bulkCorrect = async (args: {
  organizationId: string;
  actorUserId: string;
  actorMembershipId?: string | null;
  actorName: string;
  reason: string;
  corrections: Array<{
    recordId: string;
    segmentId?: string;
    status?: string;
    checkIn?: string | null;
    checkOut?: string | null;
  }>;
  payroll?: PayrollWriteContext;
}) =>
  prisma
    .$transaction(async (tx) => {
      const updated: string[] = [];
      for (const item of args.corrections) {
        const record = await tx.attendanceRecord.findFirst({
          where: { id: item.recordId, organizationId: args.organizationId },
          include: { segments: { orderBy: { checkIn: "asc" } } },
        });
        if (!record) {
          throw new HttpError(404, ATTENDANCE_MESSAGES.recordNotFound);
        }
        await assertActiveMembership(tx, args.organizationId, record.membershipId);
        if (record.locked) {
          throw new HttpError(409, ATTENDANCE_MESSAGES.recordLocked);
        }
        const workDate = dateKey(record.workDate);
        await assertPayrollUnlockedForDates(
          tx,
          args.organizationId,
          workDate,
          workDate,
          payrollCtx(args.payroll),
        );

        const before = {
          checkIn: record.checkIn?.toISOString() ?? null,
          checkOut: record.checkOut?.toISOString() ?? null,
          status: record.status,
          segments: record.segments.map((segment) => ({
            id: segment.id,
            checkIn: segment.checkIn.toISOString(),
            checkOut: segment.checkOut?.toISOString() ?? null,
          })),
        };
        const data: Prisma.AttendanceRecordUpdateInput = { statusSource: "manual" };
        const changed: string[] = [];
        if (item.status) {
          data.status = item.status as Prisma.AttendanceRecordUpdateInput["status"];
          changed.push("status");
        }

        const nextCheckIn =
          item.checkIn !== undefined ? (item.checkIn ? new Date(item.checkIn) : null) : undefined;
        const nextCheckOut =
          item.checkOut !== undefined
            ? item.checkOut
              ? new Date(item.checkOut)
              : null
            : undefined;

        const checkInActuallyChanged =
          nextCheckIn !== undefined &&
          (nextCheckIn?.getTime() ?? null) !== (record.checkIn?.getTime() ?? null);
        const checkOutActuallyChanged =
          nextCheckOut !== undefined &&
          (nextCheckOut?.getTime() ?? null) !== (record.checkOut?.getTime() ?? null);

        if (item.segmentId) {
          const targetSegment = record.segments.find((segment) => segment.id === item.segmentId);
          if (!targetSegment) {
            throw new HttpError(404, "Attendance segment not found.");
          }
          const resolvedIn = nextCheckIn !== undefined ? nextCheckIn : targetSegment.checkIn;
          const resolvedOut = nextCheckOut !== undefined ? nextCheckOut : targetSegment.checkOut;
          if (!resolvedIn) {
            throw new HttpError(400, "Segment check-in cannot be empty.");
          }
          if (resolvedOut && resolvedOut.getTime() <= resolvedIn.getTime()) {
            throw new HttpError(400, "Check-out must be after check-in.");
          }
          assertNoSegmentOverlap(record.segments, targetSegment.id, resolvedIn, resolvedOut);
          await tx.attendanceSegment.update({
            where: { id: targetSegment.id },
            data: { checkIn: resolvedIn, checkOut: resolvedOut },
          });
          if (nextCheckIn !== undefined) changed.push("checkIn");
          if (nextCheckOut !== undefined) changed.push("checkOut");
        } else if (
          record.segments.length > 1 &&
          (checkInActuallyChanged || checkOutActuallyChanged)
        ) {
          if (checkInActuallyChanged && checkOutActuallyChanged) {
            throw new HttpError(
              409,
              "This record has multiple work sessions. Specify segmentId or update only check-in or check-out to preserve break history.",
            );
          }
          if (checkOutActuallyChanged) {
            const openSegments = record.segments.filter((segment) => segment.checkOut === null);
            if (openSegments.length > 1) {
              throw new HttpError(
                409,
                "Multiple open work sessions exist for this day. Specify segmentId to correct a specific session.",
              );
            }
            const targetSegment =
              openSegments.length === 1
                ? openSegments[0]!
                : record.segments[record.segments.length - 1]!;
            if (nextCheckOut && nextCheckOut.getTime() <= targetSegment.checkIn.getTime()) {
              throw new HttpError(400, "Check-out must be after check-in.");
            }
            assertNoSegmentOverlap(
              record.segments,
              targetSegment.id,
              targetSegment.checkIn,
              nextCheckOut ?? null,
            );
            await tx.attendanceSegment.update({
              where: { id: targetSegment.id },
              data: { checkOut: nextCheckOut ?? null },
            });
            changed.push("checkOut");
          } else if (checkInActuallyChanged) {
            const targetSegment = record.segments[0]!;
            if (!nextCheckIn) {
              throw new HttpError(400, "Check-in cannot be empty when multiple sessions exist.");
            }
            if (
              targetSegment.checkOut &&
              nextCheckIn.getTime() >= targetSegment.checkOut.getTime()
            ) {
              throw new HttpError(400, "Check-in must be before check-out.");
            }
            assertNoSegmentOverlap(
              record.segments,
              targetSegment.id,
              nextCheckIn,
              targetSegment.checkOut,
            );
            await tx.attendanceSegment.update({
              where: { id: targetSegment.id },
              data: { checkIn: nextCheckIn },
            });
            changed.push("checkIn");
          }
        } else {
          const resolvedIn = nextCheckIn !== undefined ? nextCheckIn : record.checkIn;
          const resolvedOut = nextCheckOut !== undefined ? nextCheckOut : record.checkOut;
          if (resolvedIn && resolvedOut && resolvedOut.getTime() <= resolvedIn.getTime()) {
            throw new HttpError(400, "Check-out must be after check-in.");
          }
          if (nextCheckIn !== undefined) {
            data.checkIn = nextCheckIn;
            changed.push("checkIn");
          }
          if (nextCheckOut !== undefined) {
            data.checkOut = nextCheckOut;
            changed.push("checkOut");
          }
        }

        if (!changed.length) {
          continue;
        }

        let updatedRecord = await tx.attendanceRecord.update({
          where: { id: record.id },
          data,
        });

        if (changed.includes("checkIn") || changed.includes("checkOut")) {
          if (item.segmentId || record.segments.length > 1) {
            const segments = await tx.attendanceSegment.findMany({
              where: { attendanceRecordId: record.id, organizationId: args.organizationId },
              orderBy: { checkIn: "asc" },
            });
            const clocks = parentClocksFromSegments(segments);
            updatedRecord = await tx.attendanceRecord.update({
              where: { id: record.id },
              data: { checkIn: clocks.checkIn, checkOut: clocks.checkOut },
            });
          } else {
            await replaceSegmentsFromPair(tx, {
              organizationId: args.organizationId,
              attendanceRecordId: updatedRecord.id,
              checkIn: updatedRecord.checkIn,
              checkOut: updatedRecord.checkOut,
            });
          }
        }
        updated.push(record.id);

        const finalSegments = await tx.attendanceSegment.findMany({
          where: { attendanceRecordId: record.id, organizationId: args.organizationId },
          orderBy: { checkIn: "asc" },
        });

        const after = {
          checkIn: updatedRecord.checkIn?.toISOString() ?? null,
          checkOut: updatedRecord.checkOut?.toISOString() ?? null,
          status: updatedRecord.status,
          segments: finalSegments.map((segment) => ({
            id: segment.id,
            checkIn: segment.checkIn.toISOString(),
            checkOut: segment.checkOut?.toISOString() ?? null,
          })),
        };

        await writeCorrectionHistory(tx, {
          organizationId: args.organizationId,
          membershipId: record.membershipId,
          attendanceRecordId: record.id,
          before,
          after,
          changedFields: changed,
          reason: args.reason,
          actorUserId: args.actorUserId,
          actorName: args.actorName,
          source: "bulk",
        });
      }

      if (updated.length) {
        await writeAuditLog(tx, {
          organizationId: args.organizationId,
          actorUserId: args.actorUserId,
          actorName: args.actorName,
          action: "UPDATE",
          entityType: "attendance_bulk",
          entityId: updated[0]!,
          feature: "attendance",
          description: `Bulk corrected ${updated.length} attendance record(s).`,
          metadata: { recordIds: updated, reason: args.reason },
        });
      }

      return { updatedCount: updated.length, recordIds: updated };
    })
    .then(async (result) => {
      await notifyAttendanceCorrected({
        organizationId: args.organizationId,
        recordIds: result.recordIds,
        reason: args.reason,
        actor: { membershipId: args.actorMembershipId ?? null, name: args.actorName },
      });
      return result;
    });

/** An employee's own recent correction requests, newest first. */
export const listMyRegularizations = (args: {
  organizationId: string;
  membershipId: string;
  earlier: EmploymentPeriod[];
}) =>
  prisma.attendanceRegularizationRequest.findMany({
    where: employmentScope(args, args.earlier, (ids, before) => ({
      ...ids,
      ...(before ? { record: { workDate: { lt: before } } } : {}),
    })),
    include: regInclude,
    orderBy: [{ createdAt: "desc" }],
    take: 20,
  });

export const listPendingRegularizations = (args: {
  organizationId: string;
  membershipIds?: string[] | null;
}) => {
  const membershipFilter =
    args.membershipIds === null
      ? {}
      : args.membershipIds?.length
        ? { membershipId: { in: args.membershipIds } }
        : { membershipId: { in: [] as string[] } };

  return prisma.attendanceRegularizationRequest.findMany({
    where: {
      organizationId: args.organizationId,
      status: "pending",
      ...membershipFilter,
    },
    include: regInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
  });
};

export const creditCompOff = async (args: {
  organizationId: string;
  actorUserId: string;
  actorName: string;
  actorMembershipId: string | null;
  membershipId: string;
  leaveTypeId: string;
  sourceWorkDate: string;
  amount: string;
  sourceNote?: string | null;
  attendanceRecordId: string;
  payroll?: PayrollWriteContext;
}) => {
  await assertActiveMembership(prisma, args.organizationId, args.membershipId);
  await assertPayrollUnlockedForDates(
    prisma,
    args.organizationId,
    args.sourceWorkDate,
    args.sourceWorkDate,
    payrollCtx(args.payroll),
  );

  const leaveType = await prisma.leaveType.findFirst({
    where: { id: args.leaveTypeId, organizationId: args.organizationId, status: "active" },
  });
  if (!leaveType) {
    throw new HttpError(404, ATTENDANCE_MESSAGES.leaveTypeRequired);
  }

  const record = await prisma.attendanceRecord.findFirst({
    where: {
      id: args.attendanceRecordId,
      organizationId: args.organizationId,
      membershipId: args.membershipId,
    },
  });
  if (!record) {
    throw new HttpError(404, ATTENDANCE_MESSAGES.recordNotFound);
  }
  if (dateKey(record.workDate) !== args.sourceWorkDate) {
    throw new HttpError(409, "Attendance record date must match the comp-off source work date.");
  }
  const allowed = record.status === "holiday" || record.status === "present";
  if (!allowed && record.statusSource !== "overtime") {
    throw new HttpError(
      409,
      "Comp-off credit requires holiday or overtime attendance for this day.",
    );
  }

  const amount = formatUnits(parseUnits(args.amount));

  const credited = await prisma.$transaction(async (tx) => {
    const credit = await tx.compOffCredit.create({
      data: {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        leaveTypeId: args.leaveTypeId,
        sourceWorkDate: toDate(args.sourceWorkDate),
        sourceNote: args.sourceNote ?? null,
        amount,
        creditedById: args.actorMembershipId,
      },
      include: { leaveType: { select: { id: true, name: true, code: true } } },
    });

    await tx.leaveBalanceLedger.create({
      data: {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        leaveTypeId: args.leaveTypeId,
        amount,
        entryType: "comp_off",
        sourceType: COMP_OFF_SOURCE,
        sourceId: credit.id,
        note: args.sourceNote ?? `Comp-off for ${args.sourceWorkDate}`,
        effectiveFrom: toDate(args.sourceWorkDate),
        createdByUserId: args.actorUserId,
      },
    });

    await writeAuditLog(tx, {
      organizationId: args.organizationId,
      actorUserId: args.actorUserId,
      actorName: args.actorName,
      action: "CREATE",
      entityType: "comp_off_credit",
      entityId: credit.id,
      feature: "attendance",
      description: `Credited ${amount} comp-off day(s).`,
      metadata: {
        membershipId: args.membershipId,
        sourceWorkDate: args.sourceWorkDate,
        attendanceRecordId: args.attendanceRecordId,
      },
    });

    return credit;
  });

  await notifyCompOffCredited({
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    creditId: credited.id,
    amount,
    leaveTypeName: credited.leaveType?.name ?? leaveType.name,
    sourceWorkDate: args.sourceWorkDate,
    actor: { membershipId: args.actorMembershipId, name: args.actorName },
  });

  return credited;
};

export const consumeCompOffForLeave = async (args: {
  organizationId: string;
  leaveRequestId: string;
  compOffCreditIds?: string[];
}) => {
  return prisma.$transaction(async (tx) => {
    const request = await tx.leaveRequest.findFirst({
      where: { id: args.leaveRequestId, organizationId: args.organizationId },
      include: { leaveType: { select: { id: true, code: true } } },
    });
    if (!request) {
      throw new HttpError(404, "Leave request not found.");
    }
    if (request.status !== "approved") {
      throw new HttpError(409, "Comp-off can only be consumed for approved leave.");
    }

    // Approval already spends credits; only leave approved before that existed has none.
    const existing = await tx.compOffUsage.findMany({
      where: { organizationId: args.organizationId, leaveRequestId: request.id },
      select: { compOffCreditId: true },
    });
    if (existing.length) {
      return {
        consumedCreditIds: existing.map((usage) => usage.compOffCreditId),
        leaveRequestId: request.id,
      };
    }

    const credits = await tx.compOffCredit.findMany({
      where: {
        organizationId: args.organizationId,
        membershipId: request.membershipId,
        leaveTypeId: request.leaveTypeId,
        status: "available",
        ...(args.compOffCreditIds?.length ? { id: { in: args.compOffCreditIds } } : {}),
      },
      select: { amount: true, consumedAmount: true },
    });
    const totalAvailable = credits.reduce((sum, credit) => {
      const available = parseUnits(credit.amount) - parseUnits(credit.consumedAmount);
      return sum + Math.max(0, available);
    }, 0);
    if (totalAvailable < parseUnits(request.dayCount)) {
      throw new HttpError(409, "Insufficient comp-off credit for this leave request.");
    }

    await consumeCompOffCredits(tx, {
      organizationId: args.organizationId,
      membershipId: request.membershipId,
      leaveTypeId: request.leaveTypeId,
      leaveRequestId: request.id,
      dayCount: request.dayCount,
      creditIds: args.compOffCreditIds,
    });
    const usages = await tx.compOffUsage.findMany({
      where: { organizationId: args.organizationId, leaveRequestId: request.id },
      select: { compOffCreditId: true },
    });
    return {
      consumedCreditIds: usages.map((usage) => usage.compOffCreditId),
      leaveRequestId: request.id,
    };
  });
};

export { assertMembershipInOrg };
