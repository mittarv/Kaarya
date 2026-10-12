import { randomUUID } from "node:crypto";
import { writeAuditLog } from "../../lib/audit.js";
import { HttpError } from "../../lib/http.js";
import { assertPayrollUnlockedForDates, type PayrollWriteContext } from "../../lib/payroll-lock.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  notifyLeaveBalanceAdjusted,
  notifyLeaveCancelled,
  notifyLeaveDecision,
  notifyLeaveRecorded,
  notifyLeaveSubmitted,
} from "../notifications/events/leave.js";
import {
  ACTIVE_EMPLOYMENT_STATUSES,
  LEAVE_MESSAGES,
  LEAVE_SOURCE_ADJUSTMENT,
  LEAVE_SOURCE_CARRY_FORWARD,
  LEAVE_SOURCE_LEAVE_REQUEST,
  LEAVE_SOURCE_OPENING,
} from "./leave.constants.js";
import {
  addUnits,
  compareUnits,
  computeDayCount,
  describeLeaveDays,
  formatUnits,
  parseUnits,
  rangesOverlap,
} from "./leave-units.js";
import type { AdjustBalanceInput } from "./leave.validation.js";
import {
  consumeCompOffCredits,
  expireCompOffCredits,
  restoreCompOffCredits,
} from "./comp-off.service.js";

type Db = Prisma.TransactionClient | typeof prisma;

const toDate = (isoDate: string) => new Date(`${isoDate}T00:00:00.000Z`);

const dateKey = (value: Date) => value.toISOString().slice(0, 10);

const todayKey = () => dateKey(new Date());

const noticeGapDays = (startDate: string) =>
  Math.round(
    (Date.parse(`${startDate}T00:00:00Z`) - Date.parse(`${todayKey()}T00:00:00Z`)) / 86_400_000,
  );

export const noticeMessage = (minNoticeDays: number, gapDays: number) =>
  `You must apply at least ${minNoticeDays} days before the leave start date. Current gap: ${Math.max(0, gapDays)} days.`;

const WEEKDAY_NAMES = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** Why a range has no working days: weekly offs, holidays, or both. */
export const noWorkingDaysMessage = (
  startDate: string,
  endDate: string,
  holidays: ReadonlySet<string>,
  workingDays: readonly number[],
) => {
  let holidayCount = 0;
  let offCount = 0;
  for (
    let cursor = Date.parse(`${startDate}T00:00:00Z`);
    cursor <= Date.parse(`${endDate}T00:00:00Z`);
    cursor += 86_400_000
  ) {
    const day = new Date(cursor);
    if (holidays.has(dateKey(day))) holidayCount += 1;
    else if (!workingDays.includes(day.getUTCDay())) offCount += 1;
  }
  const offDays = [1, 2, 3, 4, 5, 6, 0].filter((d) => !workingDays.includes(d));
  const offNames = offDays.map((d) => WEEKDAY_NAMES[d]).join(" or ");
  const offLabel = offDays.every((d) => d === 0 || d === 6) ? "weekends" : "weekly off days";
  if (holidayCount === 0 && offDays.length) {
    return `You cannot apply this leave on ${offLabel} (${offNames}).`;
  }
  if (offCount === 0) {
    return holidayCount === 1
      ? "You cannot apply this leave on a holiday."
      : "You cannot apply this leave on holidays.";
  }
  return `You cannot apply this leave on ${offLabel} or holidays. Pick at least one working day.`;
};

const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5] as const;

const actorSelect = {
  select: { id: true, user: { select: { firstName: true, lastName: true, email: true } } },
} as const;

const requestInclude = {
  leaveType: { select: { id: true, name: true, code: true, paid: true } },
  membership: {
    select: {
      id: true,
      employeeNumber: true,
      user: { select: { firstName: true, lastName: true, email: true, avatarUrl: true } },
      department: { select: { id: true, name: true } },
      designation: { select: { name: true } },
    },
  },
  approvedBy: actorSelect,
  cancelledBy: actorSelect,
} as const;

/** Holidays attached to this entity within [startDate, endDate]. */
export const holidayDatesInRange = async (
  db: Db,
  organizationId: string,
  startDate: string,
  endDate: string,
): Promise<Set<string>> => {
  const rows = await db.organizationHolidayCalendar.findMany({
    where: { organizationId },
    select: {
      calendar: {
        select: {
          holidays: {
            where: {
              date: { gte: toDate(startDate), lte: toDate(endDate) },
            },
            select: { date: true },
          },
        },
      },
    },
  });
  const out = new Set<string>();
  for (const row of rows) {
    for (const holiday of row.calendar.holidays) {
      out.add(dateKey(holiday.date));
    }
  }
  return out;
};

/** Day-by-day split of a request against the entity's current holidays and working days. */
export const requestDayBreakdown = async (
  organizationId: string,
  request: {
    startDate: Date;
    endDate: Date;
    startHalfDay: string | null;
    endHalfDay: string | null;
  },
) => {
  const startDate = dateKey(request.startDate);
  const endDate = dateKey(request.endDate);
  const [calendars, workingDays] = await Promise.all([
    prisma.organizationHolidayCalendar.findMany({
      where: { organizationId },
      select: {
        calendar: {
          select: {
            holidays: {
              where: { date: { gte: toDate(startDate), lte: toDate(endDate) } },
              select: { date: true, name: true },
            },
          },
        },
      },
    }),
    workingDaysForOrg(prisma, organizationId),
  ]);
  const holidays = new Map<string, string>();
  for (const row of calendars) {
    for (const holiday of row.calendar.holidays) {
      holidays.set(dateKey(holiday.date), holiday.name);
    }
  }
  return describeLeaveDays(
    {
      startDate,
      endDate,
      startHalfDay: request.startHalfDay as "am" | "pm" | null,
      endHalfDay: request.endHalfDay as "am" | "pm" | null,
    },
    { holidays, workingDays },
  );
};

/** Prefer an active shift's workingDays; fall back to Mon–Fri. */
export const workingDaysForOrg = async (db: Db, organizationId: string): Promise<number[]> => {
  const shift = await db.shiftType.findFirst({
    where: { organizationId, status: "active" },
    orderBy: { createdAt: "asc" },
    select: { workingDays: true },
  });
  if (!shift?.workingDays) {
    return [...DEFAULT_WORKING_DAYS];
  }
  if (Array.isArray(shift.workingDays)) {
    const days = shift.workingDays.filter(
      (d): d is number => typeof d === "number" && d >= 0 && d <= 6,
    );
    return days.length ? days : [...DEFAULT_WORKING_DAYS];
  }
  return [...DEFAULT_WORKING_DAYS];
};

/** Sum of pending leave day counts that soft-hold balance for a type. */
export const sumPendingHold = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    leaveTypeId: string;
    excludeRequestId?: string;
  },
): Promise<string> => {
  const rows = await db.leaveRequest.findMany({
    where: {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      leaveTypeId: args.leaveTypeId,
      status: "pending",
      ...(args.excludeRequestId ? { id: { not: args.excludeRequestId } } : {}),
    },
    select: { dayCount: true },
  });
  let minor = 0;
  for (const row of rows) {
    minor += parseUnits(row.dayCount);
  }
  return formatUnits(minor);
};

/** Deterministic opening-ledger source for a membership + leave type + year. */
export const openingBalanceSourceId = (membershipId: string, leaveTypeId: string, year: number) =>
  `${membershipId}:${leaveTypeId}:${year}`;

export const carryForwardSourceId = (membershipId: string, leaveTypeId: string, year: number) =>
  `carry:${membershipId}:${leaveTypeId}:${year}`;

type LedgerYearRow = {
  amount: string;
  entryType: string;
  effectiveFrom: Date | null;
  effectiveTo: Date | null;
  createdAt: Date;
};

/** Whether a ledger row contributes to the calendar-year balance. */
export const ledgerAppliesToYear = (row: LedgerYearRow, year: number): boolean => {
  if (row.entryType === "request_debit" || row.entryType === "request_credit") {
    const anchor = row.effectiveFrom ?? row.createdAt;
    return anchor.getUTCFullYear() === year;
  }
  const yearStart = toDate(`${year}-01-01`);
  const yearEnd = toDate(`${year}-12-31`);
  const from = row.effectiveFrom ?? row.createdAt;
  const to = row.effectiveTo ?? row.effectiveFrom ?? row.createdAt;
  return from <= yearEnd && to >= yearStart;
};

const carryForwardAmount = (
  priorBalanceMinor: number,
  carryForward: boolean,
  maxCarryForward: number | null,
): number => {
  if (!carryForward || priorBalanceMinor <= 0) {
    return 0;
  }
  const cap =
    maxCarryForward !== null && Number.isFinite(maxCarryForward)
      ? parseUnits(maxCarryForward)
      : priorBalanceMinor;
  return Math.min(priorBalanceMinor, cap);
};

/**
 * Post annualAllowance as an `opening` ledger row once per membership/type/year.
 * Applies capped carry-forward from the prior calendar year when configured.
 * Both opening and carry-forward are idempotent via unique (sourceType, sourceId, entryType).
 * Carry-forward is still ensured when an opening row already exists (pre-carry DBs).
 */
export const ensureOpeningBalance = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    leaveTypeId: string;
    annualAllowance: number;
    carryForward?: boolean;
    maxCarryForward?: number | null;
    year?: number;
    actorUserId?: string | null;
  },
): Promise<void> => {
  const year = args.year ?? new Date().getUTCFullYear();
  const sourceId = openingBalanceSourceId(args.membershipId, args.leaveTypeId, year);

  const leaveType = await db.leaveType.findFirst({
    where: { id: args.leaveTypeId, organizationId: args.organizationId },
    select: { carryForward: true, maxCarryForward: true, compOff: true },
  });
  // Comp-off balance comes only from approved comp-off requests: no yearly grant or carry.
  if (leaveType?.compOff) return;
  const carryForward = args.carryForward ?? leaveType?.carryForward ?? false;
  const maxCarryForward =
    args.maxCarryForward !== undefined
      ? args.maxCarryForward
      : (leaveType?.maxCarryForward ?? null);

  if (year > 1) {
    const carrySourceId = carryForwardSourceId(args.membershipId, args.leaveTypeId, year);
    const existingCarry = await db.leaveBalanceLedger.findFirst({
      where: {
        sourceType: LEAVE_SOURCE_CARRY_FORWARD,
        sourceId: carrySourceId,
        entryType: "carry_forward",
      },
      select: { id: true },
    });
    if (!existingCarry) {
      const priorMinor = parseUnits(
        await sumBalance(db, args.organizationId, args.membershipId, args.leaveTypeId, year - 1),
      );
      const carryMinor = carryForwardAmount(
        priorMinor,
        carryForward ?? false,
        maxCarryForward ?? null,
      );
      if (carryMinor > 0) {
        try {
          await db.leaveBalanceLedger.create({
            data: {
              organizationId: args.organizationId,
              membershipId: args.membershipId,
              leaveTypeId: args.leaveTypeId,
              amount: formatUnits(carryMinor),
              entryType: "carry_forward",
              sourceType: LEAVE_SOURCE_CARRY_FORWARD,
              sourceId: carrySourceId,
              note: `Carry forward from ${year - 1}`,
              effectiveFrom: toDate(`${year}-01-01`),
              effectiveTo: toDate(`${year}-12-31`),
              createdByUserId: args.actorUserId ?? null,
            },
          });
        } catch (error) {
          if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) {
            throw error;
          }
        }
      }
    }
  }

  const existingOpening = await db.leaveBalanceLedger.findFirst({
    where: {
      sourceType: LEAVE_SOURCE_OPENING,
      sourceId,
      entryType: "opening",
    },
    select: { id: true },
  });
  if (existingOpening) return;

  if (!Number.isFinite(args.annualAllowance) || args.annualAllowance <= 0) {
    return;
  }

  try {
    await db.leaveBalanceLedger.create({
      data: {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        leaveTypeId: args.leaveTypeId,
        amount: formatUnits(parseUnits(args.annualAllowance)),
        entryType: "opening",
        sourceType: LEAVE_SOURCE_OPENING,
        sourceId,
        note: `Opening balance for ${year}`,
        effectiveFrom: toDate(`${year}-01-01`),
        effectiveTo: toDate(`${year}-12-31`),
        createdByUserId: args.actorUserId ?? null,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return;
    }
    throw error;
  }
};

/** Recompute attendance days after leave approve/cancel (day engine). */
export const recomputeAttendanceForLeave = async (args: {
  organizationId: string;
  membershipId: string;
  startDate: Date;
  endDate: Date;
  leaveRequestId: string;
}): Promise<void> => {
  const { recomputeAttendanceRange } = await import("../attendance/attendance-day-engine.js");
  await recomputeAttendanceRange(prisma, {
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    startDate: dateKey(args.startDate),
    endDate: dateKey(args.endDate),
  });
};

export const sumBalance = async (
  db: Db,
  organizationId: string,
  membershipId: string,
  leaveTypeId: string,
  year?: number,
): Promise<string> => {
  const calendarYear = year ?? new Date().getUTCFullYear();
  const [rows, leaveType] = await Promise.all([
    db.leaveBalanceLedger.findMany({
      where: { organizationId, membershipId, leaveTypeId },
      select: {
        amount: true,
        entryType: true,
        effectiveFrom: true,
        effectiveTo: true,
        createdAt: true,
      },
    }),
    db.leaveType.findFirst({
      where: { id: leaveTypeId, organizationId },
      select: { compOff: true },
    }),
  ]);
  const allTime = leaveType?.compOff ?? false;
  let minor = 0;
  for (const row of rows) {
    if (ledgerCounts(row, calendarYear, allTime)) {
      minor += parseUnits(row.amount);
    }
  }
  return formatUnits(minor);
};

/**
 * Comp-off credits outlive the calendar year (they expire on their own date and
 * expiry posts a reversing row), so a comp-off balance is the all-time ledger sum.
 */
const ledgerCounts = (row: LedgerYearRow, year: number, allTime: boolean) =>
  allTime || ledgerAppliesToYear(row, year);

/** Membership belongs to this org — no employment-status gate (for balance/view reads). */
export const assertMembershipInOrg = async (
  db: Db,
  organizationId: string,
  membershipId: string,
) => {
  const membership = await db.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: { id: true, employmentStatus: true },
  });
  if (!membership) {
    throw new HttpError(404, LEAVE_MESSAGES.membershipRequired);
  }
  return membership;
};

/** Active employment only — used when creating requests or adjusting balances. */
export const assertActiveMembership = async (
  db: Db,
  organizationId: string,
  membershipId: string,
) => {
  const membership = await assertMembershipInOrg(db, organizationId, membershipId);
  if (!ACTIVE_EMPLOYMENT_STATUSES.has(membership.employmentStatus)) {
    throw new HttpError(409, LEAVE_MESSAGES.membershipInactive);
  }
  return membership;
};

export const assertPayrollUnlocked = async (
  db: Db,
  organizationId: string,
  startDate: string,
  endDate: string,
  context?: PayrollWriteContext,
) => {
  await assertPayrollUnlockedForDates(db, organizationId, startDate, endDate, {
    ...context,
    feature: "leave",
  });
};

export const assertNoOverlap = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    startDate: string;
    endDate: string;
    startHalfDay?: string | null;
    endHalfDay?: string | null;
    excludeRequestId?: string;
  },
) => {
  const candidates = await db.leaveRequest.findMany({
    where: {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      status: { in: ["pending", "approved"] },
      ...(args.excludeRequestId ? { id: { not: args.excludeRequestId } } : {}),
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
  });

  const incoming = {
    startDate: args.startDate,
    endDate: args.endDate,
    startHalfDay: (args.startHalfDay as "am" | "pm" | null | undefined) ?? null,
    endHalfDay: (args.endHalfDay as "am" | "pm" | null | undefined) ?? null,
  };

  for (const row of candidates) {
    if (
      rangesOverlap(incoming, {
        startDate: dateKey(row.startDate),
        endDate: dateKey(row.endDate),
        startHalfDay: (row.startHalfDay as "am" | "pm" | null) ?? null,
        endHalfDay: (row.endHalfDay as "am" | "pm" | null) ?? null,
      })
    ) {
      throw new HttpError(409, LEAVE_MESSAGES.overlap);
    }
  }
};

export const createRequest = async (args: {
  organizationId: string;
  actorMembershipId: string | null;
  actorUserId: string;
  actorName: string | null;
  membershipId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalfDay: string | null;
  endHalfDay: string | null;
  dayCount: string;
  reason: string | null;
  /** HR filing on someone's behalf may backdate; self-service requests may not. */
  allowPastDates?: boolean;
  /** HR recording leave after the fact is not bound by the employee's advance-notice rule. */
  skipNoticeCheck?: boolean;
  notify?: boolean;
  payroll?: PayrollWriteContext;
}) => {
  if (!args.allowPastDates && args.startDate < todayKey()) {
    throw new HttpError(400, LEAVE_MESSAGES.pastDate);
  }
  await assertActiveMembership(prisma, args.organizationId, args.membershipId);
  await assertPayrollUnlocked(
    prisma,
    args.organizationId,
    args.startDate,
    args.endDate,
    args.payroll,
  );

  const leaveType = await prisma.leaveType.findFirst({
    where: { id: args.leaveTypeId, organizationId: args.organizationId },
  });
  if (!leaveType) {
    throw new HttpError(404, LEAVE_MESSAGES.leaveTypeRequired);
  }
  if (leaveType.status !== "active") {
    throw new HttpError(409, LEAVE_MESSAGES.leaveTypeInactive);
  }
  if (!args.skipNoticeCheck && leaveType.minNoticeDays > 0) {
    const gapDays = noticeGapDays(args.startDate);
    if (gapDays < leaveType.minNoticeDays) {
      throw new HttpError(400, noticeMessage(leaveType.minNoticeDays, gapDays));
    }
  }
  if ((args.startHalfDay || args.endHalfDay) && !leaveType.halfDayAllowed) {
    throw new HttpError(400, LEAVE_MESSAGES.halfDayNotAllowed);
  }

  await assertNoOverlap(prisma, {
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    startDate: args.startDate,
    endDate: args.endDate,
    startHalfDay: args.startHalfDay,
    endHalfDay: args.endHalfDay,
  });

  const [excludeDates, workingDays] = await Promise.all([
    holidayDatesInRange(prisma, args.organizationId, args.startDate, args.endDate),
    workingDaysForOrg(prisma, args.organizationId),
  ]);
  const dayCount = computeDayCount(
    {
      startDate: args.startDate,
      endDate: args.endDate,
      startHalfDay: args.startHalfDay as "am" | "pm" | null,
      endHalfDay: args.endHalfDay as "am" | "pm" | null,
    },
    { excludeDates, workingDays },
  );
  if (compareUnits(dayCount, "0.00") <= 0) {
    throw new HttpError(
      400,
      noWorkingDaysMessage(args.startDate, args.endDate, excludeDates, workingDays),
    );
  }

  const balanceYear = toDate(args.startDate).getUTCFullYear();
  if (leaveType.compOff) {
    await expireCompOffCredits(prisma, {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
    });
  } else {
    await ensureOpeningBalance(prisma, {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      leaveTypeId: leaveType.id,
      annualAllowance: leaveType.annualAllowance,
      carryForward: leaveType.carryForward,
      maxCarryForward: leaveType.maxCarryForward,
      year: balanceYear,
    });
  }

  const balance = await sumBalance(
    prisma,
    args.organizationId,
    args.membershipId,
    args.leaveTypeId,
    balanceYear,
  );
  const pendingHold = await sumPendingHold(prisma, {
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    leaveTypeId: args.leaveTypeId,
  });
  const available = addUnits(balance, `-${pendingHold}`);

  if (
    !leaveType.negativeBalanceAllowed &&
    compareUnits(addUnits(available, `-${dayCount}`), "0.00") < 0
  ) {
    throw new HttpError(
      409,
      leaveType.compOff ? LEAVE_MESSAGES.insufficientCompOff : LEAVE_MESSAGES.insufficientBalance,
    );
  }

  const row = await prisma.leaveRequest.create({
    data: {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      leaveTypeId: args.leaveTypeId,
      startDate: toDate(args.startDate),
      endDate: toDate(args.endDate),
      startHalfDay: args.startHalfDay,
      endHalfDay: args.endHalfDay,
      dayCount,
      status: "pending",
      balanceAtSubmit: balance,
      reason: args.reason,
    },
    include: requestInclude,
  });

  await writeAuditLog(prisma, {
    organizationId: args.organizationId,
    actorUserId: args.actorUserId,
    actorName: args.actorName,
    action: "CREATE",
    entityType: "leave_request",
    entityId: row.id,
    feature: "leave",
    description: `Submitted leave request (${dayCount} days).`,
    metadata: {
      leaveTypeId: args.leaveTypeId,
      startDate: args.startDate,
      endDate: args.endDate,
      dayCount,
      status: "pending",
    },
  });

  if (args.notify !== false) {
    await notifyLeaveSubmitted(row, {
      membershipId: args.actorMembershipId,
      name: args.actorName,
    });
  }

  return row;
};

export const approveRequest = async (args: {
  organizationId: string;
  requestId: string;
  approverMembershipId: string | null;
  approverUserId: string;
  approverName: string | null;
  decisionNote?: string | null;
  notify?: boolean;
}) => {
  return prisma
    .$transaction(async (tx) => {
      const pending = await tx.leaveRequest.findFirst({
        where: {
          id: args.requestId,
          organizationId: args.organizationId,
          status: "pending",
        },
      });
      if (!pending) {
        const existing = await tx.leaveRequest.findFirst({
          where: { id: args.requestId, organizationId: args.organizationId },
          select: { id: true, status: true },
        });
        if (!existing) throw new HttpError(404, LEAVE_MESSAGES.requestNotFound);
        throw new HttpError(409, LEAVE_MESSAGES.notPending);
      }

      await assertPayrollUnlocked(
        tx,
        args.organizationId,
        dateKey(pending.startDate),
        dateKey(pending.endDate),
      );

      const leaveType = await tx.leaveType.findFirst({
        where: { id: pending.leaveTypeId, organizationId: args.organizationId },
      });
      if (!leaveType) {
        throw new HttpError(404, LEAVE_MESSAGES.leaveTypeRequired);
      }

      const balanceYear = pending.startDate.getUTCFullYear();
      if (leaveType.compOff) {
        await expireCompOffCredits(tx, {
          organizationId: args.organizationId,
          membershipId: pending.membershipId,
        });
      }
      await ensureOpeningBalance(tx, {
        organizationId: args.organizationId,
        membershipId: pending.membershipId,
        leaveTypeId: leaveType.id,
        annualAllowance: leaveType.annualAllowance,
        carryForward: leaveType.carryForward,
        maxCarryForward: leaveType.maxCarryForward,
        year: balanceYear,
      });

      const balance = await sumBalance(
        tx,
        args.organizationId,
        pending.membershipId,
        pending.leaveTypeId,
        balanceYear,
      );
      if (
        !leaveType.negativeBalanceAllowed &&
        compareUnits(addUnits(balance, `-${pending.dayCount}`), "0.00") < 0
      ) {
        throw new HttpError(
          409,
          leaveType.compOff
            ? LEAVE_MESSAGES.insufficientCompOff
            : LEAVE_MESSAGES.insufficientBalance,
        );
      }

      const updated = await tx.leaveRequest.updateMany({
        where: {
          id: pending.id,
          organizationId: args.organizationId,
          status: "pending",
        },
        data: {
          status: "approved",
          approvedByMembershipId: args.approverMembershipId,
          approvedAt: new Date(),
          decisionNote: args.decisionNote ?? null,
        },
      });
      if (updated.count !== 1) {
        throw new HttpError(409, LEAVE_MESSAGES.notPending);
      }

      const debitAmount = formatUnits(-parseUnits(pending.dayCount));
      try {
        await tx.leaveBalanceLedger.create({
          data: {
            organizationId: args.organizationId,
            membershipId: pending.membershipId,
            leaveTypeId: pending.leaveTypeId,
            amount: debitAmount,
            entryType: "request_debit",
            sourceType: LEAVE_SOURCE_LEAVE_REQUEST,
            sourceId: pending.id,
            note: args.decisionNote ?? null,
            effectiveFrom: pending.startDate,
            effectiveTo: pending.endDate,
          },
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          throw new HttpError(409, LEAVE_MESSAGES.notPending);
        }
        throw error;
      }

      await consumeCompOffCredits(tx, {
        organizationId: args.organizationId,
        membershipId: pending.membershipId,
        leaveTypeId: pending.leaveTypeId,
        leaveRequestId: pending.id,
        dayCount: pending.dayCount,
      });

      await writeAuditLog(tx, {
        organizationId: args.organizationId,
        actorUserId: args.approverUserId,
        actorName: args.approverName,
        action: "UPDATE",
        entityType: "leave_request",
        entityId: pending.id,
        feature: "leave",
        description: `Approved leave request (${pending.dayCount} days).`,
        metadata: { status: "approved", decisionNote: args.decisionNote ?? null },
      });

      const approved = await tx.leaveRequest.findFirstOrThrow({
        where: { id: pending.id },
        include: requestInclude,
      });

      return approved;
    })
    .then(async (approved) => {
      await recomputeAttendanceForLeave({
        organizationId: args.organizationId,
        membershipId: approved.membershipId,
        startDate: approved.startDate,
        endDate: approved.endDate,
        leaveRequestId: approved.id,
      });

      if (args.notify !== false) {
        await notifyLeaveDecision(
          approved,
          "approved",
          { membershipId: args.approverMembershipId, name: args.approverName },
          args.decisionNote,
        );
      }
      return approved;
    });
};

/**
 * HR records leave an employee could not apply for themselves (for example after
 * the dates have passed). The request is created and approved in one step, so the
 * balance is debited and attendance updated exactly as for an approved request.
 */
export const recordLeave = async (args: {
  organizationId: string;
  actorMembershipId: string | null;
  actorUserId: string;
  actorName: string | null;
  membershipId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalfDay: string | null;
  endHalfDay: string | null;
  dayCount: string;
  reason: string | null;
  payroll?: PayrollWriteContext;
}) => {
  const created = await createRequest({
    ...args,
    allowPastDates: true,
    skipNoticeCheck: true,
    notify: false,
  });
  let approved: Awaited<ReturnType<typeof approveRequest>>;
  try {
    approved = await approveRequest({
      organizationId: args.organizationId,
      requestId: created.id,
      approverMembershipId: args.actorMembershipId,
      approverUserId: args.actorUserId,
      approverName: args.actorName,
      decisionNote: LEAVE_MESSAGES.recordedNote,
      notify: false,
    });
  } catch (error) {
    await prisma.leaveRequest.updateMany({
      where: { id: created.id, organizationId: args.organizationId, status: "pending" },
      data: {
        status: "cancelled",
        cancelledAt: new Date(),
        cancelledByMembershipId: args.actorMembershipId,
        cancelReason: LEAVE_MESSAGES.recordFailedNote,
      },
    });
    throw error;
  }
  await notifyLeaveRecorded(approved, {
    membershipId: args.actorMembershipId,
    name: args.actorName,
  });
  return approved;
};

export const rejectRequest = async (args: {
  organizationId: string;
  requestId: string;
  approverMembershipId: string | null;
  approverUserId: string;
  approverName: string | null;
  decisionNote: string;
}) => {
  return prisma
    .$transaction(async (tx) => {
      const updated = await tx.leaveRequest.updateMany({
        where: {
          id: args.requestId,
          organizationId: args.organizationId,
          status: "pending",
        },
        data: {
          status: "rejected",
          approvedByMembershipId: args.approverMembershipId,
          approvedAt: new Date(),
          decisionNote: args.decisionNote,
        },
      });
      if (updated.count !== 1) {
        const existing = await tx.leaveRequest.findFirst({
          where: { id: args.requestId, organizationId: args.organizationId },
          select: { id: true },
        });
        if (!existing) throw new HttpError(404, LEAVE_MESSAGES.requestNotFound);
        throw new HttpError(409, LEAVE_MESSAGES.notPending);
      }

      await writeAuditLog(tx, {
        organizationId: args.organizationId,
        actorUserId: args.approverUserId,
        actorName: args.approverName,
        action: "UPDATE",
        entityType: "leave_request",
        entityId: args.requestId,
        feature: "leave",
        description: "Rejected leave request.",
        metadata: { status: "rejected", decisionNote: args.decisionNote },
      });

      return tx.leaveRequest.findFirstOrThrow({
        where: { id: args.requestId },
        include: requestInclude,
      });
    })
    .then(async (rejected) => {
      await notifyLeaveDecision(
        rejected,
        "rejected",
        { membershipId: args.approverMembershipId, name: args.approverName },
        args.decisionNote,
      );
      return rejected;
    });
};

export const cancelRequest = async (args: {
  organizationId: string;
  requestId: string;
  actorMembershipId: string | null;
  actorUserId: string;
  actorName: string | null;
  cancelReason?: string | null;
  /** HR/admin may cancel someone else's started leave; nobody may withdraw their own. */
  allowCancelStarted?: boolean;
  payroll?: PayrollWriteContext;
}) => {
  return prisma
    .$transaction(async (tx) => {
      const existing = await tx.leaveRequest.findFirst({
        where: { id: args.requestId, organizationId: args.organizationId },
      });
      if (!existing) {
        throw new HttpError(404, LEAVE_MESSAGES.requestNotFound);
      }
      if (existing.status === "cancelled" || existing.status === "rejected") {
        throw new HttpError(409, LEAVE_MESSAGES.notCancellable);
      }

      const start = dateKey(existing.startDate);
      if (start <= todayKey() && !args.allowCancelStarted) {
        throw new HttpError(409, LEAVE_MESSAGES.notCancellableStarted);
      }

      await assertPayrollUnlocked(
        tx,
        args.organizationId,
        dateKey(existing.startDate),
        dateKey(existing.endDate),
        args.payroll,
      );

      if (existing.status === "approved") {
        await tx.leaveBalanceLedger.create({
          data: {
            organizationId: args.organizationId,
            membershipId: existing.membershipId,
            leaveTypeId: existing.leaveTypeId,
            amount: existing.dayCount,
            entryType: "request_credit",
            sourceType: LEAVE_SOURCE_LEAVE_REQUEST,
            sourceId: existing.id,
            note: args.cancelReason ?? "Leave cancelled — balance restored",
            effectiveFrom: existing.startDate,
            effectiveTo: existing.endDate,
          },
        });
        await restoreCompOffCredits(tx, {
          organizationId: args.organizationId,
          leaveRequestId: existing.id,
        });
      }

      const updated = await tx.leaveRequest.update({
        where: { id: existing.id },
        data: {
          status: "cancelled",
          cancelledAt: new Date(),
          cancelledByMembershipId: args.actorMembershipId,
          cancelReason: args.cancelReason ?? null,
        },
        include: requestInclude,
      });

      await writeAuditLog(tx, {
        organizationId: args.organizationId,
        actorUserId: args.actorUserId,
        actorName: args.actorName,
        action: "CANCEL",
        entityType: "leave_request",
        entityId: existing.id,
        feature: "leave",
        description: "Cancelled leave request.",
        metadata: {
          previousStatus: existing.status,
          cancelReason: args.cancelReason ?? null,
        },
      });

      return { updated, previousStatus: existing.status };
    })
    .then(async ({ updated, previousStatus }) => {
      await recomputeAttendanceForLeave({
        organizationId: args.organizationId,
        membershipId: updated.membershipId,
        startDate: updated.startDate,
        endDate: updated.endDate,
        leaveRequestId: updated.id,
      });

      await notifyLeaveCancelled(
        updated,
        previousStatus,
        { membershipId: args.actorMembershipId, name: args.actorName },
        args.cancelReason,
      );
      return updated;
    });
};

export const adjustBalance = async (args: {
  organizationId: string;
  actorUserId: string;
  actorMembershipId?: string | null;
  actorName: string | null;
  input: AdjustBalanceInput;
}) => {
  await assertActiveMembership(prisma, args.organizationId, args.input.membershipId);
  const leaveType = await prisma.leaveType.findFirst({
    where: { id: args.input.leaveTypeId, organizationId: args.organizationId },
  });
  if (!leaveType) {
    throw new HttpError(404, LEAVE_MESSAGES.leaveTypeRequired);
  }

  const amount = formatUnits(parseUnits(args.input.amount));
  const sourceId = randomUUID();

  const entry = await prisma.leaveBalanceLedger.create({
    data: {
      organizationId: args.organizationId,
      membershipId: args.input.membershipId,
      leaveTypeId: args.input.leaveTypeId,
      amount,
      entryType: "adjustment",
      sourceType: LEAVE_SOURCE_ADJUSTMENT,
      sourceId,
      note: args.input.note,
      effectiveFrom: args.input.effectiveFrom ? toDate(args.input.effectiveFrom) : null,
      effectiveTo: args.input.effectiveTo ? toDate(args.input.effectiveTo) : null,
      createdByUserId: args.actorUserId,
    },
  });

  const balance = await sumBalance(
    prisma,
    args.organizationId,
    args.input.membershipId,
    args.input.leaveTypeId,
  );

  await writeAuditLog(prisma, {
    organizationId: args.organizationId,
    actorUserId: args.actorUserId,
    actorName: args.actorName,
    action: "UPDATE",
    entityType: "leave_balance",
    entityId: entry.id,
    feature: "leave",
    description: `Adjusted leave balance by ${amount} days.`,
    metadata: {
      membershipId: args.input.membershipId,
      leaveTypeId: args.input.leaveTypeId,
      amount,
      note: args.input.note,
      balanceAfter: balance,
    },
  });

  await notifyLeaveBalanceAdjusted({
    organizationId: args.organizationId,
    membershipId: args.input.membershipId,
    ledgerId: entry.id,
    leaveTypeName: leaveType.name,
    amount,
    note: args.input.note,
    actor: { membershipId: args.actorMembershipId ?? null, name: args.actorName },
  });

  return { entry, balance };
};

export const listBalances = async (organizationId: string, membershipId: string) => {
  const calendarYear = new Date().getUTCFullYear();
  const leaveTypes = await prisma.leaveType.findMany({
    where: { organizationId },
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      code: true,
      status: true,
      annualAllowance: true,
      minNoticeDays: true,
      paid: true,
      compOff: true,
      carryForward: true,
      maxCarryForward: true,
    },
  });
  if (leaveTypes.some((leaveType) => leaveType.compOff)) {
    await expireCompOffCredits(prisma, { organizationId, membershipId });
  }
  const balances = await Promise.all(
    leaveTypes.map(async (leaveType) => {
      const summary = await balanceSummary(prisma, {
        organizationId,
        membershipId,
        leaveType,
        year: calendarYear,
      });
      return {
        leaveTypeId: leaveType.id,
        leaveTypeName: leaveType.name,
        leaveTypeCode: leaveType.code,
        annualAllowance: leaveType.annualAllowance,
        minNoticeDays: leaveType.minNoticeDays,
        paid: leaveType.paid,
        compOff: leaveType.compOff,
        status: leaveType.status,
        ...summary,
      };
    }),
  );
  return balances;
};

/** Balance figures for one leave type and year: what the balance cards and the apply preview show. */
export const balanceSummary = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    leaveType: {
      id: string;
      status: string;
      annualAllowance: number;
      compOff: boolean;
      carryForward?: boolean;
      maxCarryForward?: number | null;
    };
    year: number;
  },
) => {
  const { organizationId, membershipId, leaveType, year } = args;
  if (leaveType.status === "active" && !leaveType.compOff) {
    await ensureOpeningBalance(db, {
      organizationId,
      membershipId,
      leaveTypeId: leaveType.id,
      annualAllowance: leaveType.annualAllowance,
      carryForward: leaveType.carryForward,
      maxCarryForward: leaveType.maxCarryForward,
      year,
    });
  }
  const balance = await sumBalance(db, organizationId, membershipId, leaveType.id, year);
  const ledgerRows = await db.leaveBalanceLedger.findMany({
    where: { organizationId, membershipId, leaveTypeId: leaveType.id },
    select: {
      amount: true,
      entryType: true,
      effectiveFrom: true,
      effectiveTo: true,
      createdAt: true,
    },
  });
  let usedMinor = 0;
  let adjustedMinor = 0;
  for (const row of ledgerRows) {
    if (!ledgerCounts(row, year, leaveType.compOff)) continue;
    if (row.entryType === "adjustment") adjustedMinor += parseUnits(row.amount);
    if (row.entryType === "request_debit") usedMinor += Math.abs(parseUnits(row.amount));
    if (row.entryType === "request_credit") usedMinor -= parseUnits(row.amount);
  }
  if (usedMinor < 0) usedMinor = 0;
  const pending = await sumPendingHold(db, {
    organizationId,
    membershipId,
    leaveTypeId: leaveType.id,
  });
  const available = addUnits(balance, `-${pending}`);
  const entitlementMinor = parseUnits(balance) + usedMinor;
  const entitlement = formatUnits(
    entitlementMinor > 0 || leaveType.compOff
      ? Math.max(0, entitlementMinor)
      : parseUnits(leaveType.annualAllowance || 0),
  );
  return {
    entitlement,
    adjusted: formatUnits(adjustedMinor),
    balance,
    used: formatUnits(usedMinor),
    pending,
    available,
  };
};

/**
 * What submitting this request would do, without writing anything: the day count after holidays
 * and week-offs, the balance it draws from, how much is paid, and every rule that would block it.
 */
export const previewRequest = async (args: {
  organizationId: string;
  membershipId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalfDay: "am" | "pm" | null;
  endHalfDay: "am" | "pm" | null;
}) => {
  const leaveType = await prisma.leaveType.findFirst({
    where: { id: args.leaveTypeId, organizationId: args.organizationId },
  });
  if (!leaveType) {
    throw new HttpError(404, LEAVE_MESSAGES.leaveTypeRequired);
  }

  const issues: string[] = [];
  if (leaveType.status !== "active") issues.push(LEAVE_MESSAGES.leaveTypeInactive);
  if (args.startDate < todayKey()) issues.push(LEAVE_MESSAGES.pastDate);
  if ((args.startHalfDay || args.endHalfDay) && !leaveType.halfDayAllowed) {
    issues.push(LEAVE_MESSAGES.halfDayNotAllowed);
  }

  const gapDays = noticeGapDays(args.startDate);
  const noticeViolated = leaveType.minNoticeDays > 0 && gapDays < leaveType.minNoticeDays;
  if (noticeViolated) issues.push(noticeMessage(leaveType.minNoticeDays, gapDays));

  try {
    await assertNoOverlap(prisma, {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      startDate: args.startDate,
      endDate: args.endDate,
      startHalfDay: args.startHalfDay,
      endHalfDay: args.endHalfDay,
    });
  } catch (err) {
    if (err instanceof HttpError) issues.push(err.message);
    else throw err;
  }

  const [excludeDates, workingDays] = await Promise.all([
    holidayDatesInRange(prisma, args.organizationId, args.startDate, args.endDate),
    workingDaysForOrg(prisma, args.organizationId),
  ]);
  const dayCount = computeDayCount(
    {
      startDate: args.startDate,
      endDate: args.endDate,
      startHalfDay: args.startHalfDay,
      endHalfDay: args.endHalfDay,
    },
    { excludeDates, workingDays },
  );
  if (compareUnits(dayCount, "0.00") <= 0) {
    issues.push(noWorkingDaysMessage(args.startDate, args.endDate, excludeDates, workingDays));
  }

  if (leaveType.compOff) {
    await expireCompOffCredits(prisma, {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
    });
  }
  const summary = await balanceSummary(prisma, {
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    leaveType,
    year: toDate(args.startDate).getUTCFullYear(),
  });
  const availableMinor = Math.max(0, parseUnits(summary.available));
  const neededMinor = parseUnits(dayCount);
  const coveredMinor = Math.min(availableMinor, neededMinor);
  const beyondMinor = neededMinor - coveredMinor;
  if (beyondMinor > 0 && !leaveType.negativeBalanceAllowed) {
    issues.push(
      leaveType.compOff ? LEAVE_MESSAGES.insufficientCompOff : LEAVE_MESSAGES.insufficientBalance,
    );
  }

  return {
    leaveType: {
      id: leaveType.id,
      name: leaveType.name,
      paid: leaveType.paid,
      compOff: leaveType.compOff,
      minNoticeDays: leaveType.minNoticeDays,
    },
    dayCount,
    balance: summary,
    paidDays: leaveType.paid ? formatUnits(coveredMinor) : "0.00",
    unpaidDays: leaveType.paid ? formatUnits(beyondMinor) : dayCount,
    notice: { minNoticeDays: leaveType.minNoticeDays, gapDays, violated: noticeViolated },
    issues,
  };
};

export const getRequest = (organizationId: string, requestId: string) =>
  prisma.leaveRequest.findFirst({
    where: { id: requestId, organizationId },
    include: requestInclude,
  });

export const listRequests = (args: {
  organizationId: string;
  membershipIds?: string[];
  status?: string;
  leaveTypeId?: string;
  from?: string;
  to?: string;
  limit?: number;
}) =>
  prisma.leaveRequest.findMany({
    where: {
      organizationId: args.organizationId,
      ...(args.membershipIds ? { membershipId: { in: args.membershipIds } } : {}),
      ...(args.status
        ? { status: args.status as "pending" | "approved" | "rejected" | "cancelled" }
        : {}),
      ...(args.leaveTypeId ? { leaveTypeId: args.leaveTypeId } : {}),
      ...(args.from || args.to
        ? {
            AND: [
              ...(args.to ? [{ startDate: { lte: toDate(args.to) } }] : []),
              ...(args.from ? [{ endDate: { gte: toDate(args.from) } }] : []),
            ],
          }
        : {}),
    },
    include: requestInclude,
    orderBy: [{ createdAt: "desc" }],
    take: args.limit ?? 200,
  });

export const listPendingApprovals = (args: {
  organizationId: string;
  membershipIds?: string[] | null;
}) =>
  prisma.leaveRequest.findMany({
    where: {
      organizationId: args.organizationId,
      status: "pending",
      ...(args.membershipIds ? { membershipId: { in: args.membershipIds } } : {}),
    },
    include: requestInclude,
    orderBy: [{ createdAt: "asc" }],
    take: 200,
  });
