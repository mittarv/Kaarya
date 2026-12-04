import { writeAuditLog } from "../../lib/audit.js";
import { HttpError } from "../../lib/http.js";
import { assertPayrollUnlockedForDates, type PayrollWriteContext } from "../../lib/payroll-lock.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  notifyAttendanceCorrected,
  notifyCompOffCredited,
  notifyRegularizationDecision,
  notifyRegularizationSubmitted,
} from "../notifications/events/attendance.js";
import { consumeCompOffCredits } from "../leave/comp-off.service.js";
import { assertActiveMembership, assertMembershipInOrg } from "../leave/leave.service.js";
import { formatUnits, parseUnits } from "../leave/leave-units.js";
import { recomputeAttendanceRange, todayInTimeZone } from "./attendance-day-engine.js";
import { parentClocksFromSegments } from "./attendance-segments.js";
import {
  ATTENDANCE_MESSAGES,
  ATTENDANCE_SOURCE_PUNCH,
  ATTENDANCE_STATUSES,
  COMP_OFF_SOURCE,
  DEFAULT_REGULARIZATION_WINDOW_DAYS,
  isCorrectableDay,
} from "./attendance.constants.js";
import { withRequestIndex } from "../employees/request-index.js";

type Db = Prisma.TransactionClient | typeof prisma;

const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);
const dateKey = (value: Date) => value.toISOString().slice(0, 10);

const orgTimeZone = async (organizationId: string) => {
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

const missedCheckoutAt = (
  workDate: string,
  endTime: string | null | undefined,
  timeZone: string,
  checkIn: Date,
) => {
  const shiftEnd = /^\d{2}:\d{2}/.test(endTime ?? "") ? endTime!.slice(0, 5) : "23:59";
  let checkOut = wallTimeToUtc(workDate, shiftEnd, timeZone);
  if (checkOut.getTime() <= checkIn.getTime()) {
    checkOut = wallTimeToUtc(workDate, "23:59", timeZone);
  }
  if (checkOut.getTime() <= checkIn.getTime()) {
    checkOut = new Date(checkIn.getTime() + 60_000);
  }
  return checkOut;
};

/** Close open punches from earlier work dates so a missed checkout does not carry into today. */
export const closeMissedCheckouts = async (args: {
  organizationId: string;
  membershipId: string;
}) => {
  const timeZone = await orgTimeZone(args.organizationId);
  const today = todayInTimeZone(timeZone);
  const openRecords = await prisma.attendanceRecord.findMany({
    where: {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      workDate: { lt: toDate(today) },
      OR: [{ checkOut: null, checkIn: { not: null } }, { segments: { some: { checkOut: null } } }],
    },
    include: {
      segments: { orderBy: { checkIn: "asc" } },
      shiftType: { select: { endTime: true } },
    },
  });

  for (const candidate of openRecords) {
    if (candidate.locked) continue;
    const workDate = dateKey(candidate.workDate);
    try {
      await assertPayrollUnlockedForDates(prisma, args.organizationId, workDate, workDate, {
        feature: "attendance",
      });
    } catch (err) {
      if (err instanceof HttpError) continue;
      throw err;
    }
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM hrms_ce_attendance_records
        WHERE id = ${candidate.id} AND organizationId = ${args.organizationId}
        FOR UPDATE
      `;
      const record = await tx.attendanceRecord.findFirst({
        where: {
          id: candidate.id,
          organizationId: args.organizationId,
          locked: false,
        },
        include: {
          segments: { orderBy: { checkIn: "asc" } },
          shiftType: { select: { endTime: true } },
        },
      });
      if (!record) return;
      const openSegments = record.segments.filter((segment) => segment.checkOut === null);
      if (!openSegments.length && (record.checkOut || !record.checkIn)) return;

      let closed = false;
      if (!openSegments.length && record.checkIn) {
        const existing = await tx.attendanceSegment.findFirst({
          where: {
            organizationId: args.organizationId,
            attendanceRecordId: record.id,
            checkIn: record.checkIn,
          },
          select: { id: true },
        });
        if (!existing) {
          await tx.attendanceSegment.create({
            data: {
              organizationId: args.organizationId,
              attendanceRecordId: record.id,
              checkIn: record.checkIn,
              checkOut: missedCheckoutAt(
                workDate,
                record.shiftType?.endTime,
                timeZone,
                record.checkIn,
              ),
            },
          });
          closed = true;
        }
      }
      for (const segment of openSegments) {
        const updated = await tx.attendanceSegment.updateMany({
          where: {
            id: segment.id,
            organizationId: args.organizationId,
            checkOut: null,
          },
          data: {
            checkOut: missedCheckoutAt(
              workDate,
              record.shiftType?.endTime,
              timeZone,
              segment.checkIn,
            ),
          },
        });
        if (updated.count > 0) closed = true;
      }
      if (!closed) return;
      const segments = await tx.attendanceSegment.findMany({
        where: { attendanceRecordId: record.id, organizationId: args.organizationId },
        orderBy: { checkIn: "asc" },
      });
      await tx.attendanceRecord.update({
        where: { id: record.id },
        data: parentClocksFromSegments(segments),
      });
      await writeAuditLog(tx, {
        organizationId: args.organizationId,
        actorUserId: null,
        actorName: "System",
        actorType: "SYSTEM",
        action: "UPDATE",
        entityType: "attendance_record",
        entityId: record.id,
        feature: "attendance",
        description: `Automatically closed a missed checkout for ${workDate}.`,
        metadata: { membershipId: args.membershipId, workDate },
      });
    });
  }

  return today;
};

const recordInclude = {
  segments: {
    select: { id: true, checkIn: true, checkOut: true, source: true },
    orderBy: { checkIn: "asc" as const },
  },
  shiftType: { select: { id: true, name: true, code: true } },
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

export const listRecords = async (args: {
  organizationId: string;
  membershipIds?: string[] | null;
  departmentId?: string;
  from?: string;
  to?: string;
  status?: string;
  shiftTypeId?: string;
  skip: number;
  take: number;
}) => {
  const membershipFilter =
    args.membershipIds === null
      ? {}
      : args.membershipIds?.length
        ? { membershipId: { in: args.membershipIds } }
        : { membershipId: { in: [] as string[] } };

  const where: Prisma.AttendanceRecordWhereInput = {
    organizationId: args.organizationId,
    ...membershipFilter,
    ...(args.status ? { status: args.status as (typeof ATTENDANCE_STATUSES)[number] } : {}),
    ...(args.shiftTypeId ? { shiftTypeId: args.shiftTypeId } : {}),
    ...(args.from || args.to
      ? {
          workDate: {
            ...(args.from ? { gte: toDate(args.from) } : {}),
            ...(args.to ? { lte: toDate(args.to) } : {}),
          },
        }
      : {}),
    ...(args.departmentId
      ? { membership: { departmentId: args.departmentId, organizationId: args.organizationId } }
      : {}),
  };

  const [total, rows] = await Promise.all([
    prisma.attendanceRecord.count({ where }),
    prisma.attendanceRecord.findMany({
      where,
      include: recordInclude,
      orderBy: [{ workDate: "desc" }, { membershipId: "asc" }],
      skip: args.skip,
      take: args.take,
    }),
  ]);

  return { total, rows };
};

export const listRecordsForExport = (args: {
  organizationId: string;
  membershipIds?: string[] | null;
  from?: string;
  to?: string;
}) => {
  const membershipFilter =
    args.membershipIds === null
      ? {}
      : args.membershipIds?.length
        ? { membershipId: { in: args.membershipIds } }
        : { membershipId: { in: [] as string[] } };

  return prisma.attendanceRecord.findMany({
    where: {
      organizationId: args.organizationId,
      ...membershipFilter,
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
  const workDate = await closeMissedCheckouts({
    organizationId: args.organizationId,
    membershipId: args.membershipId,
  });
  await assertPayrollUnlockedForDates(
    prisma,
    args.organizationId,
    workDate,
    workDate,
    payrollCtx(args.payroll),
  );

  const now = new Date();
  const recordId = await prisma.$transaction(async (tx) => {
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
            create: { organizationId: args.organizationId, checkIn: now },
          },
        },
      });
      return created.id;
    }

    if (open && storedOpen) {
      await tx.attendanceSegment.update({
        where: { id: storedOpen.id },
        data: { checkOut: now },
      });
    } else if (open && legacyOpen?.checkIn) {
      await tx.attendanceSegment.create({
        data: {
          organizationId: args.organizationId,
          attendanceRecordId: existing.id,
          checkIn: legacyOpen.checkIn,
          checkOut: now,
        },
      });
    } else {
      await tx.attendanceSegment.create({
        data: {
          organizationId: args.organizationId,
          attendanceRecordId: existing.id,
          checkIn: now,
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

export const bulkCorrect = async (args: {
  organizationId: string;
  actorUserId: string;
  actorMembershipId?: string | null;
  actorName: string;
  reason: string;
  corrections: Array<{
    recordId: string;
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
        };
        const data: Prisma.AttendanceRecordUpdateInput = { statusSource: "manual" };
        const changed: string[] = [];
        if (item.status) {
          data.status = item.status as Prisma.AttendanceRecordUpdateInput["status"];
          changed.push("status");
        }
        if (item.checkIn !== undefined) {
          data.checkIn = item.checkIn ? new Date(item.checkIn) : null;
          changed.push("checkIn");
        }
        if (item.checkOut !== undefined) {
          data.checkOut = item.checkOut ? new Date(item.checkOut) : null;
          changed.push("checkOut");
        }
        if (!changed.length) {
          continue;
        }

        const updatedRecord = await tx.attendanceRecord.update({
          where: { id: record.id },
          data,
        });
        if (changed.includes("checkIn") || changed.includes("checkOut")) {
          await replaceSegmentsFromPair(tx, {
            organizationId: args.organizationId,
            attendanceRecordId: updatedRecord.id,
            checkIn: updatedRecord.checkIn,
            checkOut: updatedRecord.checkOut,
          });
        }
        updated.push(record.id);

        const after = {
          checkIn: updatedRecord.checkIn?.toISOString() ?? null,
          checkOut: updatedRecord.checkOut?.toISOString() ?? null,
          status: updatedRecord.status,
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
export const listMyRegularizations = (args: { organizationId: string; membershipId: string }) =>
  prisma.attendanceRegularizationRequest.findMany({
    where: { organizationId: args.organizationId, membershipId: args.membershipId },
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
