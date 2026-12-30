import { randomUUID } from "node:crypto";
import { writeAuditLog } from "../../lib/audit.js";
import { todayInTimeZone } from "../../lib/date-only.js";
import {
  FIRST_DAY_SELECT,
  firstDayHere,
  historyOwner,
  listScope,
  type EmploymentPeriod,
} from "../../lib/employment-history.js";
import { HttpError } from "../../lib/http.js";
import { logger } from "../../lib/logger.js";
import {
  assertPayrollUnlockedForDates,
  checkLeaveRequestSubmission,
  type PayrollWriteContext,
} from "../../lib/payroll-lock.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  notifyLeaveBalanceAdjusted,
  notifyLeaveCancelled,
  notifyLeaveAutoApproved,
  notifyLeaveDecision,
  notifyLeaveRecorded,
  notifyLeaveSubmitted,
} from "../notifications/events/leave.js";
import {
  ACTIVE_EMPLOYMENT_STATUSES,
  LEAVE_MESSAGES,
  LEAVE_SOURCE_ADJUSTMENT,
  LEAVE_SOURCE_LEAVE_REQUEST,
  LEAVE_SOURCE_MOVE,
  LEAVE_SOURCE_OPENING,
  adjustFloorMessage,
} from "./leave.constants.js";
import {
  computeBalance,
  cycleRuleFromType,
  cyclesMissingOpening,
  effectiveIntervalDays,
  leaveCycleForRule,
  type BalanceFigures,
  type CycleLedgerRow,
  type CyclePendingLeave,
  type CycleRule,
  type LeaveCycle,
} from "./leave-cycle.js";
import {
  addUnits,
  compareUnits,
  computeDayCount,
  describeLeaveDays,
  formatUnits,
  parseUnits,
  rangesOverlap,
  splitLeaveAroundDay,
} from "./leave-units.js";
import type { AdjustBalanceInput } from "./leave.validation.js";
import {
  consumeCompOffCredits,
  expireCompOffCredits,
  handOverCompOffCredits,
  restoreCompOffCredits,
} from "./comp-off.service.js";
import { reindexRequestSources, withRequestIndex } from "../employees/request-index.js";
import { hasAvailableLeaveType, resolveAllowanceOverrides } from "./leave-allowance.js";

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
    membershipId: string;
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
    workingDaysForMember(prisma, organizationId, request.membershipId),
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

/** Use the employee's assigned shift for leave day counts, falling back to the entity schedule. */
export const workingDaysForMember = async (
  db: Db,
  organizationId: string,
  membershipId: string,
): Promise<number[]> => {
  const member = await db.membership.findFirst({
    where: { organizationId, id: membershipId },
    select: { shiftType: { select: { workingDays: true, status: true } } },
  });
  const configured = member?.shiftType?.status === "active" ? member.shiftType.workingDays : null;
  if (Array.isArray(configured)) {
    const days = configured.filter(
      (day): day is number =>
        typeof day === "number" && Number.isInteger(day) && day >= 0 && day <= 6,
    );
    if (days.length) return days;
  }
  return workingDaysForOrg(db, organizationId);
};

export type BalanceLeaveType = {
  id: string;
  status: string;
  annualAllowance: number;
  compOff: boolean;
  carryForward: boolean;
  maxCarryForward: number | null;
  resetIntervalDays?: number | null;
  nextResetIntervalDays?: number | null;
  nextResetSetOn?: Date | string | null;
};

/** What a member's leave years hang on: joining date, exit date and today in the org's timezone. */
export type CycleContext = {
  membershipId: string;
  joinedOn: string | null;
  /** Later than joinedOn when they moved here from another entity. */
  firstDayHere: string | null;
  lastWorkingDay: string | null;
  today: string;
  designationId: string | null;
  employmentType: string | null;
};

const DEFAULT_TIMEZONE = "Asia/Kolkata";

export const loadCycleContext = async (
  db: Db,
  organizationId: string,
  membershipId: string,
): Promise<CycleContext> => {
  const membership = await db.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: {
      ...FIRST_DAY_SELECT,
      lastWorkingDay: true,
      designationId: true,
      employmentType: true,
      organization: { select: { timezone: true } },
    },
  });
  if (!membership) {
    throw new HttpError(404, LEAVE_MESSAGES.membershipRequired);
  }
  const firstDay = firstDayHere(membership);
  return {
    membershipId,
    joinedOn: membership.joinedOn ? dateKey(membership.joinedOn) : null,
    firstDayHere: firstDay ? dateKey(firstDay) : null,
    lastWorkingDay: membership.lastWorkingDay ? dateKey(membership.lastWorkingDay) : null,
    today: todayInTimeZone(membership.organization.timezone?.trim() || DEFAULT_TIMEZONE),
    designationId: membership.designationId,
    employmentType: membership.employmentType,
  };
};

/**
 * Only explicitly assigned types are available; job title wins over employee type. Days carried
 * from another entity stay usable even when the type is not assigned here, with no yearly days.
 */
export const effectiveAllowances = async (
  db: Db,
  organizationId: string,
  context: Pick<CycleContext, "membershipId" | "designationId" | "employmentType">,
  leaveTypeIds: string[],
) => {
  const employeeType = context.employmentType
    ? await db.employeeType.findFirst({
        where: { organizationId, name: context.employmentType },
        select: { id: true },
      })
    : null;
  const scopes = [
    ...(context.designationId ? [{ scopeKind: "job-title", scopeId: context.designationId }] : []),
    ...(employeeType ? [{ scopeKind: "employee-type", scopeId: employeeType.id }] : []),
  ];
  if (!leaveTypeIds.length) return new Map<string, number>();
  const [rows, carried] = await Promise.all([
    scopes.length
      ? db.leaveAllowanceOverride.findMany({
          where: { organizationId, leaveTypeId: { in: leaveTypeIds }, OR: scopes },
          select: { leaveTypeId: true, scopeKind: true, days: true },
        })
      : [],
    db.leaveBalanceLedger.findMany({
      where: {
        organizationId,
        membershipId: context.membershipId,
        leaveTypeId: { in: leaveTypeIds },
        sourceType: LEAVE_SOURCE_MOVE,
        NOT: { amount: { startsWith: "-" } },
      },
      select: { leaveTypeId: true },
    }),
  ]);
  const allowances = resolveAllowanceOverrides(rows);
  for (const { leaveTypeId } of carried) {
    if (!allowances.has(leaveTypeId)) allowances.set(leaveTypeId, 0);
  }
  return allowances;
};

/** Leavers keep the leave year they left in, so final settlement reads what they actually had. */
const balanceDate = (context: CycleContext) =>
  context.lastWorkingDay && context.lastWorkingDay < context.today
    ? context.lastWorkingDay
    : context.today;

export type LedgerRow = CycleLedgerRow & {
  leaveTypeId: string;
  sourceType: string | null;
  sourceId: string | null;
};
type PendingRow = CyclePendingLeave & { leaveTypeId: string };

const loadLedger = (
  db: Db,
  organizationId: string,
  membershipId: string,
  leaveTypeIds: string[],
): Promise<LedgerRow[]> =>
  db.leaveBalanceLedger.findMany({
    where: { organizationId, membershipId, leaveTypeId: { in: leaveTypeIds } },
    select: {
      leaveTypeId: true,
      amount: true,
      entryType: true,
      sourceType: true,
      sourceId: true,
      effectiveFrom: true,
      createdAt: true,
    },
  });

/** Pending requests soft-hold balance in the leave year they start in. */
const loadPending = (
  db: Db,
  organizationId: string,
  membershipId: string,
  leaveTypeIds: string[],
  excludeRequestId?: string,
): Promise<PendingRow[]> =>
  db.leaveRequest.findMany({
    where: {
      organizationId,
      membershipId,
      leaveTypeId: { in: leaveTypeIds },
      status: "pending",
      ...(excludeRequestId ? { id: { not: excludeRequestId } } : {}),
    },
    select: { leaveTypeId: true, startDate: true, dayCount: true },
  });

/** Deterministic opening-ledger source for a membership + leave type + leave year. */
export const openingBalanceSourceId = (
  membershipId: string,
  leaveTypeId: string,
  cycleStart: string,
) => `${membershipId}:${leaveTypeId}:${cycleStart}`;

/**
 * Grant annualAllowance as an `opening` row for every cycle up to `cycle` that has none.
 * Idempotent via the unique (sourceType, sourceId, entryType) key. Returns the rows it added.
 */
const ensureOpeningBalances = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    leaveType: BalanceLeaveType;
    context: CycleContext;
    cycle: LeaveCycle;
    rows: readonly LedgerRow[];
    rule: CycleRule;
  },
): Promise<LedgerRow[]> => {
  const { leaveType } = args;
  if (leaveType.compOff || leaveType.status !== "active" || !(leaveType.annualAllowance > 0)) {
    return [];
  }
  const missing = cyclesMissingOpening({
    rows: args.rows,
    joinedOn: args.context.joinedOn,
    lastWorkingDay: args.context.lastWorkingDay,
    target: args.cycle,
    rule: args.rule,
  });
  if (!missing.length) return [];
  const amount = formatUnits(parseUnits(leaveType.annualAllowance));
  const data = missing.map((cycle) => ({
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    leaveTypeId: leaveType.id,
    amount,
    entryType: "opening" as const,
    sourceType: LEAVE_SOURCE_OPENING,
    sourceId: openingBalanceSourceId(args.membershipId, leaveType.id, cycle.start),
    note: `Opening balance for ${cycle.start} to ${cycle.end}`,
    effectiveFrom: toDate(cycle.start),
    effectiveTo: toDate(cycle.end),
  }));
  await db.leaveBalanceLedger.createMany({ data, skipDuplicates: true });
  const createdAt = new Date();
  return data.map((row) => ({
    leaveTypeId: row.leaveTypeId,
    amount: row.amount,
    entryType: row.entryType,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    effectiveFrom: row.effectiveFrom,
    createdAt,
  }));
};

export type LeaveBalanceSummary = BalanceFigures & {
  cycle: LeaveCycle | null;
  resetIntervalDays: number | null;
};

const summarize = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    leaveType: BalanceLeaveType;
    context: CycleContext;
    date: string;
    rows: readonly LedgerRow[];
    pending: readonly PendingRow[];
  },
): Promise<LeaveBalanceSummary> => {
  const rule = cycleRuleFromType(args.leaveType);
  const cycle = leaveCycleForRule(args.context.joinedOn, args.date, rule);
  const added = cycle ? await ensureOpeningBalances(db, { ...args, cycle, rule }) : [];
  const sourceId = cycle
    ? openingBalanceSourceId(args.membershipId, args.leaveType.id, cycle.start)
    : null;
  const expectedAmount = formatUnits(parseUnits(args.leaveType.annualAllowance));
  const currentOpening = args.rows.find(
    (row) => row.sourceType === LEAVE_SOURCE_OPENING && row.sourceId === sourceId,
  );
  const syncOpening = Boolean(
    sourceId &&
    currentOpening &&
    currentOpening.amount !== expectedAmount &&
    !args.leaveType.compOff &&
    args.leaveType.status === "active",
  );
  if (syncOpening && sourceId) {
    await db.leaveBalanceLedger.updateMany({
      where: {
        organizationId: args.organizationId,
        membershipId: args.membershipId,
        leaveTypeId: args.leaveType.id,
        sourceType: LEAVE_SOURCE_OPENING,
        sourceId,
        entryType: "opening",
      },
      data: { amount: expectedAmount },
    });
  }
  return {
    ...computeBalance({
      rows: [
        ...args.rows.map((row) =>
          syncOpening && row === currentOpening ? { ...row, amount: expectedAmount } : row,
        ),
        ...added,
      ],
      pending: args.pending,
      joinedOn: args.context.joinedOn,
      cycle,
      carryForward: args.leaveType.carryForward,
      maxCarryForward: args.leaveType.maxCarryForward,
      compOff: args.leaveType.compOff,
      rule,
    }),
    cycle,
    resetIntervalDays: cycle ? effectiveIntervalDays(args.context.joinedOn, args.date, rule) : null,
  };
};

/**
 * Balance figures for one leave type in the leave year containing `date` (default: today in
 * the org's timezone, or the last working day once it has passed). This is what the balance
 * cards, apply, approve and preview read.
 */
export const balanceSummary = async (
  db: Db,
  args: {
    organizationId: string;
    membershipId: string;
    leaveType: BalanceLeaveType;
    date?: string;
    context?: CycleContext;
    excludeRequestId?: string;
    /** Ledger rows that are not saved yet, counted as if they were. */
    extraRows?: LedgerRow[];
  },
): Promise<LeaveBalanceSummary> => {
  const context =
    args.context ?? (await loadCycleContext(db, args.organizationId, args.membershipId));
  const ids = [args.leaveType.id];
  const [rows, pending, allowances] = await Promise.all([
    loadLedger(db, args.organizationId, args.membershipId, ids),
    loadPending(db, args.organizationId, args.membershipId, ids, args.excludeRequestId),
    effectiveAllowances(db, args.organizationId, context, ids),
  ]);
  return summarize(db, {
    organizationId: args.organizationId,
    membershipId: args.membershipId,
    leaveType: {
      ...args.leaveType,
      annualAllowance: allowances.get(args.leaveType.id) ?? 0,
    },
    context,
    date: args.date ?? balanceDate(context),
    rows: args.extraRows ? [...rows, ...args.extraRows] : rows,
    pending,
  });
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

export const createRequest = withRequestIndex(
  "leave",
  async (args: {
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
    /** Keep the request pending during payroll lock unless that period blocks submissions. */
    allowSubmissionDuringPayrollLock?: boolean;
    /** HR recording leave after the fact is not bound by the employee's advance-notice rule. */
    skipNoticeCheck?: boolean;
    /** Internal Leave-by-Email fallback may record unpaid leave without an assignment. */
    allowUnassignedUnpaid?: boolean;
    /** Leave-by-email counts a holiday weekday. The platform form still refuses a holiday-only range. */
    countHolidays?: boolean;
    skipAutoApproval?: boolean;
    forceAutoApproveSelf?: boolean;
    notify?: boolean;
    payroll?: PayrollWriteContext;
  }) => {
    if (!args.allowPastDates && args.startDate < todayKey()) {
      throw new HttpError(400, LEAVE_MESSAGES.pastDate);
    }
    await assertActiveMembership(prisma, args.organizationId, args.membershipId);
    const context = await loadCycleContext(prisma, args.organizationId, args.membershipId);
    if (context.firstDayHere && args.startDate < context.firstDayHere) {
      throw new HttpError(400, LEAVE_MESSAGES.beforeJoining);
    }
    let overlapsPayrollLock = false;
    if (args.allowSubmissionDuringPayrollLock) {
      overlapsPayrollLock = await checkLeaveRequestSubmission(
        prisma,
        args.organizationId,
        args.startDate,
        args.endDate,
        args.payroll,
      );
    } else {
      await assertPayrollUnlocked(
        prisma,
        args.organizationId,
        args.startDate,
        args.endDate,
        args.payroll,
      );
    }

    const leaveType = await prisma.leaveType.findFirst({
      where: { id: args.leaveTypeId, organizationId: args.organizationId },
    });
    if (!leaveType) {
      throw new HttpError(404, LEAVE_MESSAGES.leaveTypeRequired);
    }
    if (leaveType.status !== "active") {
      throw new HttpError(409, LEAVE_MESSAGES.leaveTypeInactive);
    }
    if (
      !leaveType.compOff &&
      !(args.allowUnassignedUnpaid && !leaveType.paid && leaveType.negativeBalanceAllowed)
    ) {
      const allowances = await effectiveAllowances(prisma, args.organizationId, context, [
        leaveType.id,
      ]);
      if (!allowances.has(leaveType.id)) {
        throw new HttpError(409, "This leave type is not assigned to this employee.");
      }
    }
    if (isMaternityLeaveType(leaveType)) {
      const profile = await prisma.employeeProfile.findUnique({
        where: { membershipId: args.membershipId },
        select: { gender: true },
      });
      if (!isFemaleGender(profile?.gender)) {
        throw new HttpError(400, "Maternity leave is only applicable to female employees.");
      }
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

    const [holidayDates, workingDays] = await Promise.all([
      holidayDatesInRange(prisma, args.organizationId, args.startDate, args.endDate),
      workingDaysForMember(prisma, args.organizationId, args.membershipId),
    ]);
    const excludeDates = args.countHolidays ? new Set<string>() : holidayDates;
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
      date: args.startDate,
      context,
    });

    if (
      !leaveType.negativeBalanceAllowed &&
      compareUnits(addUnits(summary.available, `-${dayCount}`), "0.00") < 0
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
        balanceAtSubmit: summary.balance,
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

    const settings = await prisma.leaveSettings.findUnique({
      where: { entityId: args.organizationId },
    });
    const autoApprove = settings?.autoApproval ?? true;

    if (
      (autoApprove || args.forceAutoApproveSelf) &&
      !args.skipAutoApproval &&
      !overlapsPayrollLock
    ) {
      let approved: Awaited<ReturnType<typeof approveRequest>>;
      try {
        approved = await approveRequest({
          organizationId: args.organizationId,
          requestId: row.id,
          approverMembershipId: null,
          approverUserId: args.actorUserId,
          approverName: "Auto-approval",
          decisionNote: "Auto-approved",
          notify: false,
          isAutoApproval: true,
        });
      } catch (error) {
        const current = await prisma.leaveRequest.findUnique({
          where: { id: row.id },
          include: requestInclude,
        });
        if (current?.status === "approved") {
          logger.warn(
            { err: error, requestId: row.id },
            "Auto-approval post-processing failed after approval was committed",
          );
          if (args.notify !== false) {
            await notifyLeaveAutoApproved(current, {
              membershipId: args.actorMembershipId,
              name: args.actorName,
            });
          }
          return current;
        }
        await prisma.leaveRequest.updateMany({
          where: { id: row.id, organizationId: args.organizationId, status: "pending" },
          data: {
            status: "cancelled",
            cancelledAt: new Date(),
            cancelReason: "Auto-approval failed",
          },
        });
        throw error;
      }
      if (args.notify !== false) {
        await notifyLeaveAutoApproved(approved, {
          membershipId: args.actorMembershipId,
          name: args.actorName,
        });
      }
      return approved;
    }

    if (args.notify !== false) {
      await notifyLeaveSubmitted(row, {
        membershipId: args.actorMembershipId,
        name: args.actorName,
      });
    }

    return row;
  },
);

export const approveRequest = withRequestIndex(
  "leave",
  async (args: {
    organizationId: string;
    requestId: string;
    approverMembershipId: string | null;
    approverUserId: string;
    approverName: string | null;
    decisionNote?: string | null;
    notify?: boolean;
    isAutoApproval?: boolean;
  }) => {
    return prisma
      .$transaction(async (tx) => {
        const pending = await tx.leaveRequest.findFirst({
          where: {
            id: args.requestId,
            organizationId: args.organizationId,
            status: "pending",
          },
          include: {
            membership: { select: { userId: true } },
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
        if (
          !args.isAutoApproval &&
          ((args.approverMembershipId && pending.membershipId === args.approverMembershipId) ||
            pending.membership?.userId === args.approverUserId)
        ) {
          throw new HttpError(403, LEAVE_MESSAGES.selfDecisionForbidden);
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

        if (leaveType.compOff) {
          await expireCompOffCredits(tx, {
            organizationId: args.organizationId,
            membershipId: pending.membershipId,
          });
        }
        const { balance } = await balanceSummary(tx, {
          organizationId: args.organizationId,
          membershipId: pending.membershipId,
          leaveType,
          date: dateKey(pending.startDate),
        });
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
  },
);

/**
 * HR records leave an employee could not apply for themselves (for example after
 * the dates have passed). The request is created and approved in one step, so the
 * balance is debited and attendance updated exactly as for an approved request.
 */
export const recordLeave = withRequestIndex(
  "leave",
  async (args: {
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
      skipAutoApproval: true,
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
  },
);

export const rejectRequest = withRequestIndex(
  "leave",
  async (args: {
    organizationId: string;
    requestId: string;
    approverMembershipId: string | null;
    approverUserId: string;
    approverName: string | null;
    decisionNote: string;
  }) => {
    return prisma
      .$transaction(async (tx) => {
        const pending = await tx.leaveRequest.findFirst({
          where: {
            id: args.requestId,
            organizationId: args.organizationId,
            status: "pending",
          },
          select: {
            id: true,
            membershipId: true,
            membership: { select: { userId: true } },
          },
        });
        if (!pending) {
          const existing = await tx.leaveRequest.findFirst({
            where: { id: args.requestId, organizationId: args.organizationId },
            select: { id: true },
          });
          if (!existing) throw new HttpError(404, LEAVE_MESSAGES.requestNotFound);
          throw new HttpError(409, LEAVE_MESSAGES.notPending);
        }
        if (
          (args.approverMembershipId && pending.membershipId === args.approverMembershipId) ||
          pending.membership?.userId === args.approverUserId
        ) {
          throw new HttpError(403, LEAVE_MESSAGES.selfDecisionForbidden);
        }

        const updated = await tx.leaveRequest.updateMany({
          where: {
            id: pending.id,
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
  },
);

/**
 * Splits an approved leave so only `date` is cancelled. The other days become approved
 * leaves of their own, and the original record shrinks to the cancelled date. Returns the
 * new shape of the original and the ids of the leaves that stay.
 */
const keepOtherDays = async (
  tx: Prisma.TransactionClient,
  leave: Prisma.LeaveRequestGetPayload<object>,
  date: string,
) => {
  const range = {
    startDate: dateKey(leave.startDate),
    endDate: dateKey(leave.endDate),
    startHalfDay: leave.startHalfDay as "am" | "pm" | null,
    endHalfDay: leave.endHalfDay as "am" | "pm" | null,
  };
  const { organizationId, membershipId, leaveTypeId } = leave;
  const [holidays, workingDays] = await Promise.all([
    holidayDatesInRange(tx, organizationId, range.startDate, range.endDate),
    workingDaysForMember(tx, organizationId, membershipId),
  ]);
  const days = describeLeaveDays(range, {
    holidays: new Map([...holidays].map((day) => [day, ""])),
    workingDays,
  });
  const split = splitLeaveAroundDay({ ...range, dayCount: leave.dayCount }, days, date);
  if (!split) throw new HttpError(409, LEAVE_MESSAGES.dateNotOnLeave);

  const keptIds: string[] = [];
  for (const part of split.kept) {
    const dates = { startDate: toDate(part.startDate), endDate: toDate(part.endDate) };
    const kept = await tx.leaveRequest.create({
      data: {
        organizationId,
        membershipId,
        leaveTypeId,
        ...part,
        ...dates,
        status: "approved",
        balanceAtSubmit: leave.balanceAtSubmit,
        reason: leave.reason,
        approvedByMembershipId: leave.approvedByMembershipId,
        approvedAt: leave.approvedAt,
        decisionNote: leave.decisionNote,
        createdAt: leave.createdAt,
      },
    });
    await tx.leaveBalanceLedger.create({
      data: {
        organizationId,
        membershipId,
        leaveTypeId,
        amount: formatUnits(-parseUnits(part.dayCount)),
        entryType: "request_debit",
        sourceType: LEAVE_SOURCE_LEAVE_REQUEST,
        sourceId: kept.id,
        note: `Days kept after ${date} was cancelled`,
        effectiveFrom: dates.startDate,
        effectiveTo: dates.endDate,
      },
    });
    await handOverCompOffCredits(tx, {
      organizationId,
      fromLeaveRequestId: leave.id,
      toLeaveRequestId: kept.id,
      dayCount: part.dayCount,
    });
    await tx.attendanceRecord.updateMany({
      where: {
        organizationId,
        leaveRequestId: leave.id,
        workDate: { gte: dates.startDate, lte: dates.endDate },
      },
      data: { leaveRequestId: kept.id },
    });
    keptIds.push(kept.id);
  }
  return {
    keptIds,
    cancelled: { ...split.cancelled, startDate: toDate(date), endDate: toDate(date) },
  };
};

export const cancelRequest = withRequestIndex(
  "leave",
  async (args: {
    organizationId: string;
    requestId: string;
    actorMembershipId: string | null;
    actorUserId: string;
    actorName: string | null;
    cancelReason?: string | null;
    /** Cancel only this date; the other days stay approved. */
    date?: string;
    /** HR/admin may cancel someone else's leave after it has ended. */
    allowCancelStarted?: boolean;
    payroll?: PayrollWriteContext;
  }) => {
    return prisma
      .$transaction(async (tx) => {
        if (args.date) {
          // Two dates of one leave cancelled together must not both split the same record.
          await tx.$queryRaw`SELECT id FROM hrms_ce_leave_requests WHERE id = ${args.requestId} FOR UPDATE`;
        }
        const existing = await tx.leaveRequest.findFirst({
          where: { id: args.requestId, organizationId: args.organizationId },
        });
        if (!existing) {
          throw new HttpError(404, LEAVE_MESSAGES.requestNotFound);
        }
        if (existing.status === "cancelled" || existing.status === "rejected") {
          throw new HttpError(409, LEAVE_MESSAGES.notCancellable);
        }
        const { date } = args;
        if (date && existing.status !== "approved") {
          throw new HttpError(409, LEAVE_MESSAGES.notCancellable);
        }
        if (date && (date < dateKey(existing.startDate) || date > dateKey(existing.endDate))) {
          throw new HttpError(409, LEAVE_MESSAGES.dateNotOnLeave);
        }

        if (!args.allowCancelStarted) {
          const [settings, organization] = await Promise.all([
            tx.leaveSettings.findUnique({
              where: { entityId: args.organizationId },
              select: { autoApproval: true },
            }),
            tx.organization.findFirst({
              where: { id: args.organizationId },
              select: { timezone: true },
            }),
          ]);
          if (settings ? settings.autoApproval : true) {
            throw new HttpError(409, LEAVE_MESSAGES.notCancellableAutoApproval);
          }
          const orgToday = todayInTimeZone(organization?.timezone?.trim() || DEFAULT_TIMEZONE);
          if (dateKey(existing.startDate) <= orgToday) {
            throw new HttpError(409, LEAVE_MESSAGES.notCancellableStarted);
          }
        }

        await assertPayrollUnlocked(
          tx,
          args.organizationId,
          date ?? dateKey(existing.startDate),
          date ?? dateKey(existing.endDate),
          args.payroll,
        );

        const split = date ? await keepOtherDays(tx, existing, date) : null;
        const keptIds = split?.keptIds ?? [];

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
            ...(keptIds.length ? split?.cancelled : {}),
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
          description: keptIds.length
            ? `Cancelled ${date} of a leave request.`
            : "Cancelled leave request.",
          metadata: {
            previousStatus: existing.status,
            cancelReason: args.cancelReason ?? null,
            ...(keptIds.length
              ? {
                  originalStartDate: dateKey(existing.startDate),
                  originalEndDate: dateKey(existing.endDate),
                  originalDayCount: existing.dayCount,
                  keptRequestIds: keptIds,
                }
              : {}),
          },
        });

        return { updated, previousStatus: existing.status, keptIds };
      })
      .then(async ({ updated, previousStatus, keptIds }) => {
        if (keptIds.length) {
          void reindexRequestSources(args.organizationId, "leave", keptIds);
        }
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
  },
);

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

  const amountMinor = parseUnits(args.input.amount);
  if (amountMinor === 0) {
    throw new HttpError(400, LEAVE_MESSAGES.amountZero);
  }
  const amount = formatUnits(amountMinor);

  const context = await loadCycleContext(prisma, args.organizationId, args.input.membershipId);
  // Stamped explicitly so the row lands in the leave year that was checked, whatever the UTC day.
  const effectiveFrom = args.input.effectiveFrom ?? context.today;
  if (leaveType.compOff) {
    await expireCompOffCredits(prisma, {
      organizationId: args.organizationId,
      membershipId: args.input.membershipId,
    });
  }
  const before = await balanceSummary(prisma, {
    organizationId: args.organizationId,
    membershipId: args.input.membershipId,
    leaveType,
    date: context.joinedOn && effectiveFrom < context.joinedOn ? context.joinedOn : effectiveFrom,
    context,
  });
  const availableMinor = parseUnits(before.available);
  if (amountMinor < 0 && !leaveType.negativeBalanceAllowed && availableMinor + amountMinor < 0) {
    throw new HttpError(409, adjustFloorMessage(formatUnits(Math.max(0, availableMinor))));
  }

  const entry = await prisma.leaveBalanceLedger.create({
    data: {
      organizationId: args.organizationId,
      membershipId: args.input.membershipId,
      leaveTypeId: args.input.leaveTypeId,
      amount,
      entryType: "adjustment",
      sourceType: LEAVE_SOURCE_ADJUSTMENT,
      sourceId: randomUUID(),
      note: args.input.note,
      effectiveFrom: toDate(effectiveFrom),
      effectiveTo: args.input.effectiveTo ? toDate(args.input.effectiveTo) : null,
      createdByUserId: args.actorUserId,
    },
  });

  const balance = addUnits(before.balance, amount);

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

export const isMaternityLeaveType = (leaveType: { name?: string | null; code?: string | null }) =>
  /\bmaternity\b/i.test(leaveType.name ?? "") ||
  (leaveType.code ?? "").trim().toLowerCase() === "maternity";

export const isFemaleGender = (gender: string | null | undefined) =>
  (gender ?? "").trim().toLowerCase() === "female";

/** Assigned leave types' balances for the current leave year, plus earned comp off. */
export const listBalances = async (organizationId: string, membershipId: string) => {
  const [allLeaveTypes, context, profile] = await Promise.all([
    prisma.leaveType.findMany({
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
        resetIntervalDays: true,
        nextResetIntervalDays: true,
        nextResetSetOn: true,
      },
    }),
    loadCycleContext(prisma, organizationId, membershipId),
    prisma.employeeProfile.findUnique({
      where: { membershipId },
      select: { gender: true },
    }),
  ]);
  const female = isFemaleGender(profile?.gender);
  const leaveTypes = female
    ? allLeaveTypes
    : allLeaveTypes.filter((leaveType) => !isMaternityLeaveType(leaveType));
  if (leaveTypes.some((leaveType) => leaveType.compOff)) {
    await expireCompOffCredits(prisma, { organizationId, membershipId });
  }
  const ids = leaveTypes.map((leaveType) => leaveType.id);
  const [rows, pending, allowances] = await Promise.all([
    loadLedger(prisma, organizationId, membershipId, ids),
    loadPending(prisma, organizationId, membershipId, ids),
    effectiveAllowances(prisma, organizationId, context, ids),
  ]);
  const earnedCompOffIds = new Set(rows.map((row) => row.leaveTypeId));
  const availableTypes = leaveTypes.filter((leaveType) =>
    hasAvailableLeaveType(leaveType.id, leaveType.compOff, allowances, earnedCompOffIds),
  );
  return Promise.all(
    availableTypes.map(async (leaveType) => {
      const effectiveType = Object.assign({}, leaveType, {
        annualAllowance: allowances.get(leaveType.id) ?? 0,
      });
      const { cycle, ...summary } = await summarize(prisma, {
        organizationId,
        membershipId,
        leaveType: effectiveType,
        context,
        date: balanceDate(context),
        rows: rows.filter((row) => row.leaveTypeId === leaveType.id),
        pending: pending.filter((row) => row.leaveTypeId === leaveType.id),
      });
      return {
        leaveTypeId: leaveType.id,
        leaveTypeName: leaveType.name,
        leaveTypeCode: leaveType.code,
        annualAllowance: effectiveType.annualAllowance,
        minNoticeDays: leaveType.minNoticeDays,
        paid: leaveType.paid,
        compOff: leaveType.compOff,
        status: leaveType.status,
        cycleStart: cycle?.start ?? null,
        cycleEnd: cycle?.end ?? null,
        ...summary,
      };
    }),
  );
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
  excludeRequestId?: string;
  allowPastDates?: boolean;
  skipNoticeCheck?: boolean;
}) => {
  const leaveType = await prisma.leaveType.findFirst({
    where: { id: args.leaveTypeId, organizationId: args.organizationId },
  });
  if (!leaveType) {
    throw new HttpError(404, LEAVE_MESSAGES.leaveTypeRequired);
  }

  const context = await loadCycleContext(prisma, args.organizationId, args.membershipId);
  const beforeJoining = context.firstDayHere !== null && args.startDate < context.firstDayHere;
  const issues: string[] = [];
  if (leaveType.status !== "active") issues.push(LEAVE_MESSAGES.leaveTypeInactive);
  if (!leaveType.compOff) {
    const allowances = await effectiveAllowances(prisma, args.organizationId, context, [
      leaveType.id,
    ]);
    if (!allowances.has(leaveType.id)) {
      issues.push("This leave type is not assigned to this employee.");
    }
  }
  if (isMaternityLeaveType(leaveType)) {
    const profile = await prisma.employeeProfile.findUnique({
      where: { membershipId: args.membershipId },
      select: { gender: true },
    });
    if (!isFemaleGender(profile?.gender)) {
      issues.push("Maternity leave is only applicable to female employees.");
    }
  }
  if (beforeJoining) issues.push(LEAVE_MESSAGES.beforeJoining);
  if (!args.allowPastDates && args.startDate < todayKey()) issues.push(LEAVE_MESSAGES.pastDate);
  if ((args.startHalfDay || args.endHalfDay) && !leaveType.halfDayAllowed) {
    issues.push(LEAVE_MESSAGES.halfDayNotAllowed);
  }

  const gapDays = noticeGapDays(args.startDate);
  const noticeViolated =
    !args.skipNoticeCheck && leaveType.minNoticeDays > 0 && gapDays < leaveType.minNoticeDays;
  if (noticeViolated) issues.push(noticeMessage(leaveType.minNoticeDays, gapDays));

  try {
    await assertNoOverlap(prisma, {
      organizationId: args.organizationId,
      membershipId: args.membershipId,
      startDate: args.startDate,
      endDate: args.endDate,
      startHalfDay: args.startHalfDay,
      endHalfDay: args.endHalfDay,
      excludeRequestId: args.excludeRequestId,
    });
  } catch (err) {
    if (err instanceof HttpError) issues.push(err.message);
    else throw err;
  }

  const [excludeDates, workingDays] = await Promise.all([
    holidayDatesInRange(prisma, args.organizationId, args.startDate, args.endDate),
    workingDaysForMember(prisma, args.organizationId, args.membershipId),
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
    date: args.startDate,
    context,
    excludeRequestId: args.excludeRequestId,
  });
  const availableMinor = Math.max(0, parseUnits(summary.available));
  const neededMinor = parseUnits(dayCount);
  const coveredMinor = Math.min(availableMinor, neededMinor);
  const beyondMinor = neededMinor - coveredMinor;
  if (beyondMinor > 0 && !leaveType.negativeBalanceAllowed && !beforeJoining) {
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

/** A request from an earlier entity, when it belongs to the history of a member here. Read only. */
export const getEarlierRequest = async (organizationId: string, requestId: string) => {
  const row = await prisma.leaveRequest.findUnique({
    where: { id: requestId },
    include: requestInclude,
  });
  const owner =
    row &&
    (await historyOwner(prisma, organizationId, {
      organizationId: row.organizationId,
      membershipId: row.membershipId,
      on: row.startDate,
    }));
  return owner ? { row, ...owner } : null;
};

type RequestListFilter = {
  organizationId: string;
  membershipIds?: string[];
  status?: string;
  leaveTypeId?: string;
  from?: string;
  to?: string;
  /** Earlier employments of the one person listed. */
  earlier?: EmploymentPeriod[];
};

const requestListWhere = (args: RequestListFilter) => ({
  ...listScope(args, (before) => ({ startDate: { lt: before } })),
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
});

/** A page of requests: newest submitted first, or newest leave first when `byStartDate`. */
export const listRequests = (
  args: RequestListFilter & { limit?: number; skip?: number; byStartDate?: boolean },
) =>
  prisma.leaveRequest.findMany({
    where: requestListWhere(args),
    include: requestInclude,
    orderBy: args.byStartDate ? [{ startDate: "desc" }, { id: "desc" }] : [{ createdAt: "desc" }],
    ...(args.skip ? { skip: args.skip } : {}),
    take: args.limit ?? 200,
  });

/** Totals across every matching request, not only one page. `dayCount` is text, so it is summed here. */
export const summarizeRequests = async (args: RequestListFilter) => {
  const where = requestListWhere(args);
  const [total, approved] = await Promise.all([
    prisma.leaveRequest.count({ where }),
    prisma.leaveRequest.findMany({
      where: { AND: [where, { status: "approved" as const }] },
      select: { dayCount: true },
    }),
  ]);
  return {
    total,
    approvedDays: approved.reduce((sum, row) => sum + (Number(row.dayCount) || 0), 0),
  };
};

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
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 200,
  });

export const updateRequest = withRequestIndex(
  "leave",
  async (args: {
    organizationId: string;
    requestId: string;
    actorMembershipId: string | null;
    actorUserId: string;
    actorName: string | null;
    startDate?: string;
    endDate?: string;
    leaveTypeId?: string;
    startHalfDay?: string | null;
    endHalfDay?: string | null;
    reason?: string | null;
    payroll?: PayrollWriteContext;
  }) => {
    const existing = await prisma.leaveRequest.findFirst({
      where: { id: args.requestId, organizationId: args.organizationId },
      include: { leaveType: true },
    });
    if (!existing) {
      throw new HttpError(404, LEAVE_MESSAGES.requestNotFound);
    }
    if (existing.status !== "pending") {
      throw new HttpError(400, "Only pending leave requests can be edited.");
    }
    const startDate = args.startDate ?? dateKey(existing.startDate);
    const endDate = args.endDate ?? dateKey(existing.endDate);
    const leaveTypeId = args.leaveTypeId ?? existing.leaveTypeId;
    const startHalfDay =
      args.startHalfDay !== undefined ? args.startHalfDay : existing.startHalfDay;
    const endHalfDay = args.endHalfDay !== undefined ? args.endHalfDay : existing.endHalfDay;
    const reason = args.reason !== undefined ? args.reason : existing.reason;

    if (endDate < startDate) {
      throw new HttpError(400, LEAVE_MESSAGES.endBeforeStart);
    }

    const leaveType = await prisma.leaveType.findFirst({
      where: { id: leaveTypeId, organizationId: args.organizationId },
    });
    if (!leaveType) {
      throw new HttpError(404, LEAVE_MESSAGES.leaveTypeRequired);
    }
    if (leaveType.status !== "active") {
      throw new HttpError(409, LEAVE_MESSAGES.leaveTypeInactive);
    }

    await assertNoOverlap(prisma, {
      organizationId: args.organizationId,
      membershipId: existing.membershipId,
      startDate,
      endDate,
      startHalfDay: (startHalfDay as "am" | "pm" | null) ?? null,
      endHalfDay: (endHalfDay as "am" | "pm" | null) ?? null,
      excludeRequestId: existing.id,
    });

    const existingStartDate = dateKey(existing.startDate);
    const existingEndDate = dateKey(existing.endDate);
    const datesUnchanged =
      startDate === existingStartDate &&
      endDate === existingEndDate &&
      (startHalfDay ?? null) === (existing.startHalfDay ?? null) &&
      (endHalfDay ?? null) === (existing.endHalfDay ?? null);

    if (!datesUnchanged || leaveTypeId !== existing.leaveTypeId) {
      await assertPayrollUnlocked(prisma, args.organizationId, startDate, endDate, args.payroll);
      if (startDate !== existingStartDate || endDate !== existingEndDate) {
        await assertPayrollUnlocked(
          prisma,
          args.organizationId,
          existingStartDate,
          existingEndDate,
          args.payroll,
        );
      }
    }

    const isAdminActingForOther = existing.membershipId !== args.actorMembershipId;

    const preview = await previewRequest({
      organizationId: args.organizationId,
      membershipId: existing.membershipId,
      leaveTypeId,
      startDate,
      endDate,
      startHalfDay: (startHalfDay as "am" | "pm" | null) ?? null,
      endHalfDay: (endHalfDay as "am" | "pm" | null) ?? null,
      excludeRequestId: existing.id,
      allowPastDates: datesUnchanged || isAdminActingForOther,
      skipNoticeCheck: datesUnchanged || isAdminActingForOther,
    });

    if (preview.issues.length > 0) {
      throw new HttpError(400, preview.issues[0]);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.leaveRequest.updateMany({
        where: { id: existing.id, organizationId: args.organizationId, status: "pending" },
        data: {
          leaveTypeId,
          startDate: toDate(startDate),
          endDate: toDate(endDate),
          startHalfDay: (startHalfDay as "am" | "pm" | null) ?? null,
          endHalfDay: (endHalfDay as "am" | "pm" | null) ?? null,
          dayCount: preview.dayCount,
          reason,
        },
      });
      if (result.count !== 1) {
        throw new HttpError(400, "Only pending leave requests can be edited.");
      }
      return tx.leaveRequest.findFirstOrThrow({
        where: { id: existing.id, organizationId: args.organizationId },
        include: requestInclude,
      });
    });

    await writeAuditLog(prisma, {
      organizationId: args.organizationId,
      actorUserId: args.actorUserId,
      action: "UPDATE",
      entityType: "leave_request",
      entityId: updated.id,
      feature: "leave",
      description: `Updated leave request (${preview.dayCount} days)`,
      metadata: {
        membershipId: existing.membershipId,
        startDate,
        endDate,
        dayCount: preview.dayCount,
      },
    });

    return updated;
  },
);

export const getLeaveSettings = async (organizationId: string) => {
  try {
    const row = await prisma.leaveSettings.findUnique({
      where: { entityId: organizationId },
    });
    return {
      autoApproval: row ? row.autoApproval : true,
    };
  } catch {
    return {
      autoApproval: true,
    };
  }
};

export const updateLeaveSettings = async (args: {
  organizationId: string;
  autoApproval: boolean;
  actorUserId: string;
  actorName: string | null;
}) => {
  const row = await prisma.leaveSettings.upsert({
    where: { entityId: args.organizationId },
    create: {
      entityId: args.organizationId,
      autoApproval: args.autoApproval,
    },
    update: {
      autoApproval: args.autoApproval,
    },
  });

  await writeAuditLog(prisma, {
    organizationId: args.organizationId,
    actorUserId: args.actorUserId,
    actorName: args.actorName,
    action: "UPDATE",
    entityType: "leave_settings",
    entityId: args.organizationId,
    feature: "leave",
    description: `Updated leave auto-approval to ${args.autoApproval ? "enabled" : "disabled"}.`,
    metadata: { autoApproval: args.autoApproval },
  });

  return {
    autoApproval: row.autoApproval,
  };
};
