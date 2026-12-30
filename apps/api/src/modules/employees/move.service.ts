import { randomUUID } from "node:crypto";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { toDate, todayInTimeZone } from "../../lib/date-only.js";
import {
  DEACTIVATED_EMPLOYMENT_STATUS,
  loadOffboardCheck,
  type OffboardBlocker,
} from "../../lib/employee-offboard.js";
import { employeeNumberTaken, setEmployeeNumber } from "../../lib/employee-number.js";
import { HttpError } from "../../lib/http.js";
import { syncMembershipProfileComplete } from "../../lib/membership-employment.js";
import { resolveOrgStructureIds } from "../../lib/org-structure.js";
import { MEMBER_ROLE_SLUG } from "../../lib/permissions.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  isEligibleReportingManager,
  REPORTING_MANAGER_INELIGIBLE_MESSAGE,
} from "../../lib/reporting-managers.js";
import { moduleEnabled } from "../../middleware/module-enabled.js";
import { COMP_OFF_SOURCE } from "../attendance/attendance.constants.js";
import { recomputeAttendanceRange } from "../attendance/attendance-day-engine.js";
import { lockAttendanceMembership } from "../attendance/attendance-punch-lock.js";
import {
  consumeCompOffCredits,
  expireCompOffCredits,
  restoreCompOffCredits,
} from "../leave/comp-off.service.js";
import { LEAVE_SOURCE_LEAVE_REQUEST, LEAVE_SOURCE_MOVE } from "../leave/leave.constants.js";
import {
  balanceSummary,
  effectiveAllowances,
  holidayDatesInRange,
  isFemaleGender,
  isMaternityLeaveType,
  loadCycleContext,
  workingDaysForMember,
  type LedgerRow,
} from "../leave/leave.service.js";
import { computeDayCount, formatUnits, parseUnits } from "../leave/leave-units.js";
import { notifyEmployeeMoved } from "../notifications/events/employee-move.js";
import { formatDay } from "../notifications/events/format.js";
import { TDS_NEWEST_FIRST } from "../payroll/employee-tds.service.js";
import { payStartDate, periodKey, periodLabel } from "../payroll/payroll-run.rules.js";
import { estimateArrears, lockPayrollRuns } from "../payroll/payroll-run.service.js";
import { indianTaxYear } from "../payroll/salary-tds.js";
import {
  blocksNow,
  copyableCustomFields,
  dayBefore,
  instalmentsAfterMove,
  moveDateProblem,
  splitLeave,
  type LeaveRange,
} from "./move.rules.js";
import { nextEmployeeNumber } from "./provision.js";
import { reindexRequestSources } from "./request-index.js";

type Tx = Prisma.TransactionClient;

const SETTLED_PAYSLIPS = ["finalized", "published"];
const CLAIMS_TO_DECIDE = ["submitted", "under_review"];
const CLAIMS_TO_PAY = [
  "approved",
  "partially_approved",
  "ready_for_payout",
  "queued_for_payroll",
  "payment_failed",
];
/** A move back to back with a big payroll waits for it, and a late one replays months of days. */
const MOVE_TX = { timeout: 120_000, maxWait: 15_000 } as const;

const dateKey = (value: Date) => value.toISOString().slice(0, 10);
const halfDay = (value: string | null) => value as "am" | "pm" | null;
const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const memberSelect = {
  id: true,
  userId: true,
  organizationId: true,
  roleSlug: true,
  isEmployed: true,
  employeeNumber: true,
  employmentStatus: true,
  employmentType: true,
  joinedOn: true,
  rejoinedOn: true,
  lastWorkingDay: true,
  confirmedOn: true,
  workType: true,
  workLocation: true,
  primaryWorkLocation: true,
  secondaryWorkLocation: true,
  user: { select: { firstName: true, lastName: true, email: true } },
  organization: { select: { id: true, name: true, slug: true, timezone: true, currency: true } },
} satisfies Prisma.MembershipSelect;

type MovingMember = Prisma.MembershipGetPayload<{ select: typeof memberSelect }>;

type LeaveDays = LeaveRange & { id: string; leaveTypeId: string; dayCount: string };

const upcomingLeaves = async (db: Tx, member: MovingMember, effectiveOn: string) =>
  (
    await db.leaveRequest.findMany({
      where: {
        organizationId: member.organizationId,
        membershipId: member.id,
        status: "approved",
        endDate: { gte: toDate(effectiveOn) },
      },
      orderBy: { startDate: "asc" },
    })
  ).map((row) => ({ ...row, startDate: dateKey(row.startDate), endDate: dateKey(row.endDate) }));

export const daysOf = async (
  db: Tx,
  organizationId: string,
  membershipId: string,
  range: LeaveRange,
) => {
  const [holidays, workingDays] = await Promise.all([
    holidayDatesInRange(db, organizationId, range.startDate, range.endDate),
    workingDaysForMember(db, organizationId, membershipId),
  ]);
  return computeDayCount(
    {
      startDate: range.startDate,
      endDate: range.endDate,
      startHalfDay: halfDay(range.startHalfDay),
      endHalfDay: halfDay(range.endHalfDay),
    },
    { excludeDates: holidays, workingDays },
  );
};

/** Ledger rows as they will be once leave after the move is handed over. */
const releasedLeaveRows = async (
  db: Tx,
  member: MovingMember,
  leaves: LeaveDays[],
  effectiveOn: string,
) => {
  const rows: LedgerRow[] = [];
  for (const leave of leaves) {
    const parts = splitLeave(leave, effectiveOn);
    if (!parts) continue;
    const kept = parts.stays
      ? await daysOf(db, member.organizationId, member.id, parts.stays)
      : "0.00";
    rows.push({
      leaveTypeId: leave.leaveTypeId,
      amount: formatUnits(parseUnits(leave.dayCount) - parseUnits(kept)),
      entryType: "request_credit",
      sourceType: LEAVE_SOURCE_LEAVE_REQUEST,
      sourceId: leave.id,
      effectiveFrom: toDate(leave.startDate),
      createdAt: new Date(),
    });
  }
  return rows;
};

export type CarriedLeave = {
  leaveTypeId: string;
  name: string;
  compOff: boolean;
  days: string;
  /** False for a type they never got days of, so there is nothing to carry. */
  given: boolean;
};

/**
 * What the person has left of each leave type on their last day. `released` holds leave that
 * is still booked but will be handed over. Active types they were never given are listed with 0.
 */
const balancesOnLastDay = async (
  db: Tx,
  member: MovingMember,
  lastDay: string,
  released: LedgerRow[],
): Promise<CarriedLeave[]> => {
  const args = { organizationId: member.organizationId, membershipId: member.id };
  await expireCompOffCredits(db, args);
  const [types, context, profile] = await Promise.all([
    db.leaveType.findMany({
      where: { organizationId: member.organizationId },
      orderBy: { name: "asc" },
    }),
    loadCycleContext(db, member.organizationId, member.id),
    db.employeeProfile.findUnique({
      where: { membershipId: member.id },
      select: { gender: true },
    }),
  ]);
  const carried: CarriedLeave[] = [];
  for (const leaveType of types) {
    const extraRows = released.filter((row) => row.leaveTypeId === leaveType.id);
    // Their leave page hides it too.
    if (!extraRows.length && isMaternityLeaveType(leaveType) && !isFemaleGender(profile?.gender)) {
      continue;
    }
    const figures = await balanceSummary(db, {
      ...args,
      leaveType,
      date: lastDay,
      context: { ...context, lastWorkingDay: lastDay },
      extraRows,
    });
    const given =
      parseUnits(figures.entitlement) !== 0 ||
      parseUnits(figures.balance) !== 0 ||
      extraRows.length > 0;
    if (!given && leaveType.status !== "active") continue;
    carried.push({
      leaveTypeId: leaveType.id,
      name: leaveType.name,
      compOff: leaveType.compOff,
      days: figures.balance,
      given,
    });
  }
  return carried;
};

/** True while the entity can still pay something with the person's last month. */
const lastMonthIsOpen = async (db: Tx, member: MovingMember, lastDay: string) => {
  const period = {
    periodYear: Number(lastDay.slice(0, 4)),
    periodMonth: Number(lastDay.slice(5, 7)),
  };
  const run = await db.payrollRun.findFirst({
    where: { entityId: member.organizationId, ...period },
    select: {
      closedAt: true,
      payslips: { where: { membershipId: member.id }, select: { status: true } },
    },
  });
  return (
    !run || (!run.closedAt && !run.payslips.some((slip) => SETTLED_PAYSLIPS.includes(slip.status)))
  );
};

const pendingRequests = async (db: Tx, organizationId: string, membershipId: string) => {
  const own = { organizationId, membershipId };
  const [leave, compOff, corrections, requests, profile, documents] = await Promise.all([
    db.leaveRequest.count({ where: { ...own, status: "pending" } }),
    db.compOffRequest.count({ where: { ...own, status: "pending" } }),
    db.attendanceRegularizationRequest.count({ where: { ...own, status: "pending" } }),
    db.employeeRequest.count({
      where: { ...own, status: { in: ["pending", "under_review"] } },
    }),
    db.profileChangeRequest.count({ where: { ...own, status: "pending" } }),
    db.employeeDocument.count({ where: { ...own, verificationStatus: "pending" } }),
  ]);
  return [
    { id: "pending_leave", label: "Pending leave", count: leave },
    { id: "pending_comp_off", label: "Pending comp off", count: compOff },
    { id: "pending_attendance", label: "Pending attendance correction", count: corrections },
    { id: "pending_requests", label: "Open request", count: requests },
    { id: "pending_profile", label: "Pending profile change", count: profile },
    { id: "pending_documents", label: "Document waiting for review", count: documents },
  ].filter((row) => row.count > 0);
};

const movingMember = (db: Tx, organizationId: string, membershipId: string) =>
  db.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: memberSelect,
  });

/** The new entity must be another active one; its id comes from the request. */
const destinationEntity = async (db: Tx, fromOrganizationId: string, toOrganizationId: string) => {
  const entity = await db.organization.findFirst({
    where: { id: toOrganizationId, status: "ACTIVE", NOT: { id: fromOrganizationId } },
    select: { id: true, name: true, slug: true, currency: true },
  });
  if (!entity) throw new HttpError(400, "Choose another active entity.");
  return entity;
};

export type MoveTarget = {
  organizationId: string;
  membershipId: string;
  toOrganizationId: string;
  effectiveOn: string;
  /** The waiting move being carried out now. */
  scheduledMoveId?: string;
};

const loadMove = async (db: Tx, input: MoveTarget) => {
  const { organizationId, effectiveOn } = input;
  const lastDay = dayBefore(effectiveOn);
  const [member, entity] = await Promise.all([
    movingMember(db, organizationId, input.membershipId),
    destinationEntity(db, organizationId, input.toOrganizationId),
  ]);
  if (!member) throw new HttpError(404, "Person not found.");
  const existing = await db.membership.findUnique({
    where: { userId_organizationId: { userId: member.userId, organizationId: entity.id } },
    select: memberSelect,
  });

  const blockers: OffboardBlocker[] = [];
  const offboard = await loadOffboardCheck(db, organizationId, member.id);
  blockers.push(...(offboard?.blockers ?? []));
  if (!member.isEmployed) {
    blockers.push({
      id: "not_employed",
      label: "Not an employee here",
      detail: "This account runs the entity and is not on its employee list.",
    });
  }
  if (existing && existing.employmentStatus !== DEACTIVATED_EMPLOYMENT_STATUS) {
    blockers.push({
      id: "already_in_entity",
      label: `Already in ${entity.name}`,
      detail: existing.isEmployed
        ? `They are already an active employee of ${entity.name}.`
        : `They run ${entity.name} as an admin. Remove that access first.`,
    });
  }
  if (existing?.employmentStatus === DEACTIVATED_EMPLOYMENT_STATUS && !existing.lastWorkingDay) {
    blockers.push({
      id: "no_last_day",
      label: `No last working day in ${entity.name}`,
      detail: `They worked in ${entity.name} before. Record their last working day there first.`,
    });
  }
  const today = todayInTimeZone(member.organization.timezone?.trim() || "Asia/Kolkata");
  const dateProblem = moveDateProblem({
    effectiveOn,
    stintStart: payStartDate(member),
    lastDayInDestination: existing?.lastWorkingDay ? dateKey(existing.lastWorkingDay) : null,
  });
  if (dateProblem) blockers.push({ id: "move_date", label: "Move date", detail: dateProblem });

  const waiting = await db.scheduledMove.findFirst({
    where: {
      membershipId: member.id,
      status: "scheduled",
      ...(input.scheduledMoveId ? { id: { not: input.scheduledMoveId } } : {}),
    },
    select: { effectiveOn: true, toOrganization: { select: { name: true } } },
  });
  if (waiting) {
    blockers.push({
      id: "move_scheduled",
      label: "A move is already scheduled",
      detail: `They move to ${waiting.toOrganization.name} on ${formatDay(waiting.effectiveOn)}. Cancel that move first.`,
    });
  }

  const typeChange = await db.employmentChange.findFirst({
    where: { membershipId: member.id, status: "scheduled" },
    select: { employmentType: true, effectiveOn: true },
  });
  if (typeChange) {
    blockers.push({
      id: "type_change_scheduled",
      label: "An employee type change is scheduled",
      detail: `They become ${typeChange.employmentType} on ${formatDay(typeChange.effectiveOn)}. Cancel that change under Employee type first.`,
    });
  }

  const from = toDate(effectiveOn);
  const own = { organizationId, membershipId: member.id };
  const [openExit, settledSlip, locks, pending, claims, open, leaves] = await Promise.all([
    db.exitCase.findFirst({ where: { ...own, status: { not: "closed" } }, select: { id: true } }),
    db.payslip.findFirst({
      where: {
        entityId: organizationId,
        membershipId: member.id,
        status: { in: SETTLED_PAYSLIPS },
        run: { periodEnd: { gte: from } },
      },
      orderBy: { run: { periodStart: "desc" } },
      select: { status: true, run: { select: { periodYear: true, periodMonth: true } } },
    }),
    db.payrollPeriodLock.findMany({
      where: {
        organizationId: { in: [organizationId, entity.id] },
        locked: true,
        endDate: { gte: from },
      },
      select: { organizationId: true, periodName: true },
      orderBy: { startDate: "asc" },
    }),
    pendingRequests(db, organizationId, member.id),
    db.reimbursementClaim.findMany({
      where: {
        entityId: organizationId,
        membershipId: member.id,
        status: { in: [...CLAIMS_TO_DECIDE, ...CLAIMS_TO_PAY] },
      },
      select: { status: true },
    }),
    lastMonthIsOpen(db, member, lastDay),
    upcomingLeaves(db, member, effectiveOn),
  ]);

  if (openExit) {
    blockers.push({
      id: "exit_case",
      label: "Open exit case",
      detail: "Close or cancel their exit case first.",
    });
  }
  if (settledSlip) {
    const month = periodLabel(settledSlip.run.periodYear, settledSlip.run.periodMonth);
    blockers.push({
      id: "settled_payslip",
      label: `${month} is already ${settledSlip.status}`,
      detail:
        settledSlip.status === "published"
          ? `Their ${month} payslip already pays for days after the move. Choose a date after ${month}.`
          : `Their ${month} payslip already pays for days after the move. Choose a date after ${month}, or have Finance reopen it.`,
    });
  }
  for (const lock of locks) {
    const there = lock.organizationId === entity.id;
    blockers.push({
      id: there ? "locked_period_there" : "locked_period",
      label: `${lock.periodName} is locked in ${there ? entity.name : member.organization.name}`,
      detail: "Unlock that period, or choose a date after it.",
    });
  }
  for (const row of pending) {
    blockers.push({
      ...row,
      detail: `Approve or reject ${plural(row.count, "item")} in ${member.organization.name} first.`,
    });
  }
  const undecided = claims.filter((claim) => CLAIMS_TO_DECIDE.includes(claim.status)).length;
  if (undecided) {
    blockers.push({
      id: "pending_claims",
      label: "Pending reimbursement",
      detail: `Decide ${plural(undecided, "claim")} first.`,
      count: undecided,
    });
  }
  const unpaid = claims.length - undecided;
  if (unpaid && !open) {
    blockers.push({
      id: "unpaid_claims",
      label: "Approved claim not paid",
      detail: `Their last month here is already settled, so ${plural(unpaid, "claim")} must be paid first.`,
      count: unpaid,
    });
  }
  if (!open && (await estimateArrears(db, organizationId, member.id)).length) {
    blockers.push({
      id: "arrears",
      label: "Arrears still owed",
      detail:
        "Their last month here is already settled. Reopen a finalized month to pay the arrears, or pay them outside payroll.",
    });
  }

  return { member, entity, existing, blockers, leaves, lastDay, future: effectiveOn > today };
};

type EarlierMembership = { id: string; employeeNumber: string | null } | null;

/**
 * The number they keep in the new entity. Someone there may have it or have had it: then it is the
 * one they had there before, or the next free one.
 */
const suggestedNumber = async (
  db: Tx,
  organizationId: string,
  current: string | null,
  existing: EarlierMembership,
): Promise<{ value: string; from: "same" | "earlier" | "next" }> => {
  if (current && !(await employeeNumberTaken(db, organizationId, current, existing?.id ?? null))) {
    return { value: current, from: "same" };
  }
  if (existing?.employeeNumber) return { value: existing.employeeNumber, from: "earlier" };
  return { value: await nextEmployeeNumber(db, organizationId), from: "next" };
};

/** Everything that blocks the move, and the leave they would carry. Changes nothing. */
export const loadMoveCheck = async (input: MoveTarget) =>
  prisma.$transaction(async (tx) => {
    const move = await loadMove(tx, input);
    const released = await releasedLeaveRows(tx, move.member, move.leaves, input.effectiveOn);
    const balances = await balancesOnLastDay(tx, move.member, move.lastDay, released);
    const targets = await tx.leaveType.findMany({
      where: { organizationId: move.entity.id, status: "active" },
      select: { id: true, name: true, compOff: true },
    });
    const booked = new Set(move.leaves.map((leave) => leave.leaveTypeId));
    const number = await suggestedNumber(
      tx,
      move.entity.id,
      move.member.employeeNumber,
      move.existing,
    );
    return {
      canMove: !move.blockers.some((blocker) => blocksNow(blocker, move.future)),
      /** Their first day is still ahead, so the move waits until then. */
      future: move.future,
      blockers: move.blockers,
      fromEntity: { id: move.member.organization.id, name: move.member.organization.name },
      toEntity: { id: move.entity.id, name: move.entity.name },
      effectiveOn: input.effectiveOn,
      lastDay: move.lastDay,
      returning: Boolean(move.existing),
      /** Their employee type here. The new entity's own type of that name is suggested. */
      employmentType: move.member.employmentType,
      suggestedEmployeeNumber: number.value,
      employeeNumberFrom: number.from,
      leave: balances.map((row) => ({
        ...row,
        /** Approved leave after the move uses this type, so it must be matched. */
        booked: booked.has(row.leaveTypeId),
        suggestedLeaveTypeId:
          targets.find((type) =>
            row.compOff
              ? type.compOff
              : !type.compOff && type.name.trim().toLowerCase() === row.name.trim().toLowerCase(),
          )?.id ?? null,
      })),
    };
  }, MOVE_TX);

export type LeaveMatch = { leaveTypeId: string; toLeaveTypeId: string | null };

export type MoveInput = MoveTarget & {
  departmentId: string;
  designationId: string;
  /** A type of the new entity. Moves scheduled before this choice existed keep the same name. */
  employmentType?: string;
  reportsToMembershipId: string | null;
  /** Null takes the shift of the employee type. */
  shiftTypeId: string | null;
  employeeNumber: string | null;
  leave: LeaveMatch[];
  /**
   * `reset` leaves the balances behind and starts at the new entity's yearly days. Comp off was
   * earned, so it is still matched. Moves scheduled before this choice existed carry.
   */
  leaveMode?: "carry" | "reset";
  actor: { userId: string; membershipId: string | null; name: string | null };
};

const assertEligibleManager = async (input: MoveInput) => {
  if (
    input.reportsToMembershipId &&
    !(await isEligibleReportingManager(input.toOrganizationId, input.reportsToMembershipId))
  ) {
    throw new HttpError(400, REPORTING_MANAGER_INELIGIBLE_MESSAGE);
  }
};

/** Whether what is left of a leave type goes along. */
const carries = (input: MoveInput, row: CarriedLeave) => input.leaveMode !== "reset" || row.compOff;

/** The new entity's own employee type, with the shift and leave days it is set up to give. */
const checkedEmployeeType = async (
  tx: Tx,
  input: MoveInput,
  current: string | null,
  designationId: string,
) => {
  const organizationId = input.toOrganizationId;
  const name = input.employmentType ?? current;
  if (!name) throw new HttpError(400, "Select an employee type.");
  const [type, leaveTypes, leaveOn, attendanceOn] = await Promise.all([
    tx.employeeType.findFirst({
      where: { organizationId, name },
      select: { name: true, defaultShiftType: { select: { id: true, status: true } } },
    }),
    tx.leaveType.findMany({
      where: { organizationId, status: "active" },
      select: { id: true },
    }),
    moduleEnabled(organizationId, "leave"),
    moduleEnabled(organizationId, "attendance"),
  ]);
  if (!type) {
    throw new HttpError(400, `${name} is not an employee type in the new entity. Select another.`);
  }
  const typeShift = type.defaultShiftType?.status === "active" ? type.defaultShiftType.id : null;
  const shiftTypeId = input.shiftTypeId ?? typeShift;
  if (!shiftTypeId && attendanceOn) {
    throw new HttpError(
      409,
      `${type.name} has no shift in the new entity. Select a shift, or set one for that type there first.`,
    );
  }
  if (leaveOn) {
    // Without a person, so days carried from an earlier entity do not count as a setup.
    const days = await effectiveAllowances(
      tx,
      organizationId,
      { membershipId: "", designationId, employmentType: type.name },
      leaveTypes.map((row) => row.id),
    );
    if (!days.size) {
      throw new HttpError(
        409,
        `${type.name} has no yearly leave days in the new entity. Set them there for that type or job title first.`,
      );
    }
  }
  return { employmentType: type.name, shiftTypeId };
};

/** Every choice must belong to the new entity; the ids come from the request. */
const checkedPlacement = async (
  tx: Tx,
  input: MoveInput,
  current: Pick<MovingMember, "employeeNumber" | "employmentType">,
  existing: EarlierMembership,
) => {
  const returningId = existing?.id ?? null;
  const organizationId = input.toOrganizationId;
  const structure = await resolveOrgStructureIds(tx, organizationId, {
    departmentId: input.departmentId,
    designationId: input.designationId,
  });
  if (!structure.ok) throw new HttpError(400, structure.message);
  if (!structure.departmentId) throw new HttpError(400, "Select a department.");
  if (!structure.designationId) throw new HttpError(400, "Select a job title.");
  if (input.shiftTypeId) {
    const shift = await tx.shiftType.findFirst({
      where: { id: input.shiftTypeId, organizationId, status: "active" },
      select: { id: true },
    });
    if (!shift) throw new HttpError(400, "Select a valid shift.");
  }
  if (input.reportsToMembershipId) {
    const manager = await tx.membership.findFirst({
      where: {
        id: input.reportsToMembershipId,
        organizationId,
        employmentStatus: { not: DEACTIVATED_EMPLOYMENT_STATUS },
      },
      select: { id: true },
    });
    if (!manager || manager.id === returningId) {
      throw new HttpError(400, "Reporting manager not found.");
    }
  }
  const wanted = input.employeeNumber?.trim();
  if (wanted && (await employeeNumberTaken(tx, organizationId, wanted, returningId))) {
    throw new HttpError(409, "That employee ID was already used in the new entity.");
  }
  return {
    ...(await checkedEmployeeType(tx, input, current.employmentType, structure.designationId)),
    departmentId: structure.departmentId,
    designationId: structure.designationId,
    employeeNumber:
      wanted || (await suggestedNumber(tx, organizationId, current.employeeNumber, existing)).value,
  };
};

const checkedLeaveMatches = async (
  tx: Tx,
  input: MoveInput,
  balances: CarriedLeave[],
  leaves: LeaveDays[],
) => {
  const targets = new Map(
    (
      await tx.leaveType.findMany({
        where: { organizationId: input.toOrganizationId, status: "active" },
      })
    ).map((type) => [type.id, type]),
  );
  const matches = new Map(input.leave.map((row) => [row.leaveTypeId, row.toLeaveTypeId]));
  for (const row of balances) {
    const toId = matches.get(row.leaveTypeId);
    const booked = leaves.some((leave) => leave.leaveTypeId === row.leaveTypeId);
    if (toId === undefined) {
      if (!row.given || !(booked || carries(input, row))) continue;
      throw new HttpError(409, `Choose what happens to their ${row.name} balance.`);
    }
    if (toId === null) {
      if (booked) {
        throw new HttpError(
          400,
          `They have approved ${row.name} after the move. Match it to a leave type in the new entity, or cancel that leave first.`,
        );
      }
      continue;
    }
    const target = targets.get(toId);
    if (!target) throw new HttpError(400, "That leave type is not in the new entity.");
    if (target.compOff !== row.compOff) {
      throw new HttpError(400, "Comp off can only be matched to comp off.");
    }
  }
  return { matches, targets };
};

/** Saves a move for its first day. The same checks run again then, before anything changes. */
export const scheduleMove = async (input: MoveInput) => {
  await assertEligibleManager(input);
  try {
    return await prisma.$transaction(async (tx) => {
      const move = await loadMove(tx, input);
      if (!move.future) throw new HttpError(409, "That day has already started. Check again.");
      const blockers = move.blockers.filter((blocker) => blocksNow(blocker, true));
      if (blockers.length) throw new MoveBlockedError(blockers);
      await checkedPlacement(tx, input, move.member, move.existing);
      const released = await releasedLeaveRows(tx, move.member, move.leaves, input.effectiveOn);
      const balances = await balancesOnLastDay(tx, move.member, move.lastDay, released);
      await checkedLeaveMatches(tx, input, balances, move.leaves);
      const { organizationId, membershipId, toOrganizationId, effectiveOn, ...request } = input;
      const saved = await tx.scheduledMove.create({
        data: {
          organizationId,
          membershipId,
          toOrganizationId,
          effectiveOn: toDate(effectiveOn),
          request,
          pendingKey: membershipId,
          createdByUserId: input.actor.userId,
        },
      });
      const personName = actorDisplayName(move.member.user) || "an employee";
      await writeAuditLog(tx, {
        organizationId,
        actorUserId: input.actor.userId,
        actorName: input.actor.name,
        action: "SCHEDULE",
        entityType: "membership",
        entityId: membershipId,
        module: "operations",
        feature: "employee_records",
        description: `Scheduled ${personName} to move to ${move.entity.name} from ${effectiveOn}.`,
      });
      return { scheduledMoveId: saved.id, personName, toEntity: move.entity, effectiveOn };
    }, MOVE_TX);
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      throw new HttpError(409, "A move is already scheduled for this person.");
    }
    throw error;
  }
};

/** Closes the stint in the old entity and opens one in the new entity. */
const switchEmployment = async (
  tx: Tx,
  input: MoveInput,
  member: MovingMember,
  existing: MovingMember | null,
  placement: Awaited<ReturnType<typeof checkedPlacement>>,
) => {
  const effectiveOn = toDate(input.effectiveOn);
  await tx.membership.update({
    where: { id: member.id },
    data: {
      employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS,
      lastWorkingDay: toDate(dayBefore(input.effectiveOn)),
    },
  });
  if (existing) {
    await tx.employmentStint.create({
      data: {
        organizationId: existing.organizationId,
        membershipId: existing.id,
        startedOn: existing.rejoinedOn ?? existing.joinedOn,
        endedOn: existing.lastWorkingDay!,
      },
    });
  }
  const { employeeNumber, ...place } = placement;
  const data = {
    ...place,
    // An earlier admin role does not come back with a move; the job title decides access.
    roleSlug: MEMBER_ROLE_SLUG,
    isEmployed: true,
    employmentStatus: "active",
    joinedOn: member.joinedOn ?? effectiveOn,
    rejoinedOn: effectiveOn,
    confirmedOn: member.confirmedOn,
    lastWorkingDay: null,
    offboardNote: null,
    salaryGradeId: null,
    businessUnitId: null,
    businessUnitCustom: null,
    reportsToMembershipId: input.reportsToMembershipId,
    workType: member.workType,
    workLocation: member.workLocation,
    primaryWorkLocation: member.primaryWorkLocation,
    secondaryWorkLocation: member.secondaryWorkLocation,
  };
  const saved = existing
    ? await tx.membership.update({ where: { id: existing.id }, data })
    : await tx.membership.create({
        data: { ...data, userId: member.userId, organizationId: input.toOrganizationId },
      });
  await setEmployeeNumber(tx, saved, employeeNumber);
  return saved;
};

/** Personal, bank and tax details. The PF account number belongs to the old employer. */
const copyProfile = async (tx: Tx, input: MoveInput, member: MovingMember, toId: string) => {
  const profile = await tx.employeeProfile.findUnique({ where: { membershipId: member.id } });
  if (profile) {
    const { id: _id, membershipId: _member, updatedAt: _at, pfNumber: _pf, ...details } = profile;
    await tx.employeeProfile.upsert({
      where: { membershipId: toId },
      create: { ...details, membershipId: toId },
      update: details,
    });
  }

  const [values, fields] = await Promise.all([
    tx.employeeCustomFieldValue.findMany({
      where: { membershipId: member.id },
      include: { definition: true },
    }),
    tx.employeeCustomFieldDefinition.findMany({
      where: { organizationId: input.toOrganizationId },
    }),
  ]);
  for (const { definitionId, value } of copyableCustomFields(values, fields)) {
    await tx.employeeCustomFieldValue.upsert({
      where: { membershipId_definitionId: { membershipId: toId, definitionId } },
      create: { membershipId: toId, definitionId, value },
      update: { value },
    });
  }

  const [year, month] = input.effectiveOn.split("-").map(Number);
  const tds = await tx.employeeTds.findFirst({
    where: {
      entityId: member.organizationId,
      membershipId: member.id,
      taxYear: indianTaxYear(year!, month!),
    },
    orderBy: TDS_NEWEST_FIRST,
  });
  if (tds) {
    await tx.employeeTds.create({
      data: {
        entityId: input.toOrganizationId,
        membershipId: toId,
        taxYear: tds.taxYear,
        details: tds.details as Prisma.InputJsonValue,
        createdByUserId: input.actor.userId,
        createdByName: input.actor.name ?? "Unknown",
      },
    });
  }
};

/** Hands approved leave after the move over to the new entity, splitting leave across the date. */
const moveLeave = async (
  tx: Tx,
  input: MoveInput,
  names: { from: string; to: string },
  leaves: Awaited<ReturnType<typeof upcomingLeaves>>,
) => {
  const from = { organizationId: input.organizationId, membershipId: input.membershipId };
  const incoming: Array<{ oldId: string; leaveTypeId: string; range: LeaveRange }> = [];
  const changedIds: string[] = [];
  const approve = async (
    owner: { organizationId: string; membershipId: string },
    source: (typeof leaves)[number],
    leaveTypeId: string,
    range: LeaveRange,
    decisionNote: string,
    approvedByMembershipId: string | null,
  ) => {
    const dayCount = await daysOf(tx, owner.organizationId, owner.membershipId, range);
    if (parseUnits(dayCount) === 0) return null;
    const created = await tx.leaveRequest.create({
      data: {
        ...owner,
        leaveTypeId,
        startDate: toDate(range.startDate),
        endDate: toDate(range.endDate),
        startHalfDay: range.startHalfDay,
        endHalfDay: range.endHalfDay,
        dayCount,
        status: "approved",
        balanceAtSubmit: source.balanceAtSubmit,
        reason: source.reason,
        approvedByMembershipId,
        approvedAt: source.approvedAt ?? new Date(),
        decisionNote,
      },
    });
    await tx.leaveBalanceLedger.create({
      data: {
        ...owner,
        leaveTypeId,
        amount: formatUnits(-parseUnits(dayCount)),
        entryType: "request_debit",
        sourceType: LEAVE_SOURCE_LEAVE_REQUEST,
        sourceId: created.id,
        note: decisionNote,
        effectiveFrom: created.startDate,
        effectiveTo: created.endDate,
      },
    });
    await consumeCompOffCredits(tx, {
      ...owner,
      leaveTypeId,
      leaveRequestId: created.id,
      dayCount,
    });
    return created.id;
  };

  for (const leave of leaves) {
    const parts = splitLeave(leave, input.effectiveOn);
    if (!parts) continue;
    const note = `Moved to ${names.to}`;
    await tx.leaveRequest.update({
      where: { id: leave.id },
      data: {
        status: "cancelled",
        cancelledAt: new Date(),
        cancelledByMembershipId: input.actor.membershipId,
        cancelReason: note,
      },
    });
    await tx.leaveBalanceLedger.create({
      data: {
        ...from,
        leaveTypeId: leave.leaveTypeId,
        amount: leave.dayCount,
        entryType: "request_credit",
        sourceType: LEAVE_SOURCE_LEAVE_REQUEST,
        sourceId: leave.id,
        note,
        effectiveFrom: toDate(leave.startDate),
        effectiveTo: toDate(leave.endDate),
      },
    });
    await restoreCompOffCredits(tx, {
      organizationId: input.organizationId,
      leaveRequestId: leave.id,
    });
    changedIds.push(leave.id);
    if (parts.stays) {
      const kept = await approve(
        from,
        leave,
        leave.leaveTypeId,
        parts.stays,
        `Days before the move to ${names.to}`,
        leave.approvedByMembershipId,
      );
      if (kept) {
        changedIds.push(kept);
        await tx.attendanceRecord.updateMany({
          where: {
            ...from,
            leaveRequestId: leave.id,
            workDate: { lt: toDate(input.effectiveOn) },
          },
          data: { leaveRequestId: kept },
        });
      }
    }
    incoming.push({ oldId: leave.id, leaveTypeId: leave.leaveTypeId, range: parts.moves });
  }

  return {
    changedIds,
    /** Runs once the new membership, its shift and its comp-off credits exist. */
    createIn: async (toId: string, matches: Map<string, string | null>) => {
      const owner = { organizationId: input.toOrganizationId, membershipId: toId };
      const created: Array<{ oldId: string; id: string; endDate: string }> = [];
      for (const { oldId, leaveTypeId, range } of incoming) {
        const source = leaves.find((leave) => leave.id === oldId)!;
        const id = await approve(
          owner,
          source,
          matches.get(leaveTypeId)!,
          range,
          `Approved in ${names.from} before the move`,
          null,
        );
        if (id) created.push({ oldId, id, endDate: range.endDate });
      }
      return created;
    },
  };
};

/** The unused part of each comp-off credit, with its expiry date. */
const moveCompOff = async (
  tx: Tx,
  input: MoveInput,
  toId: string,
  moveId: string,
  names: { from: string; to: string },
  matches: Map<string, string | null>,
) => {
  const credits = await tx.compOffCredit.findMany({
    where: {
      organizationId: input.organizationId,
      membershipId: input.membershipId,
      status: "available",
    },
  });
  for (const credit of credits) {
    const leaveTypeId = matches.get(credit.leaveTypeId);
    const left = parseUnits(credit.amount) - parseUnits(credit.consumedAmount);
    if (!leaveTypeId || left <= 0) continue;
    await tx.compOffCredit.update({
      where: { id: credit.id },
      data: { consumedAmount: credit.amount, status: "consumed" },
    });
    await tx.leaveBalanceLedger.create({
      data: {
        organizationId: input.organizationId,
        membershipId: input.membershipId,
        leaveTypeId: credit.leaveTypeId,
        amount: formatUnits(-left),
        entryType: "comp_off",
        sourceType: LEAVE_SOURCE_MOVE,
        sourceId: `${moveId}:${credit.id}`,
        note: `Moved to ${names.to}`,
        effectiveFrom: toDate(dayBefore(input.effectiveOn)),
      },
    });
    // Someone coming back already has the credit for that day, spent when it left.
    const known = await tx.compOffCredit.findUnique({
      where: {
        membershipId_sourceWorkDate: { membershipId: toId, sourceWorkDate: credit.sourceWorkDate },
      },
    });
    const target = known
      ? await tx.compOffCredit.update({
          where: { id: known.id },
          data: {
            amount: formatUnits(parseUnits(known.consumedAmount) + left),
            status: "available",
            leaveTypeId,
            expiresOn: credit.expiresOn,
          },
        })
      : await tx.compOffCredit.create({
          data: {
            organizationId: input.toOrganizationId,
            membershipId: toId,
            leaveTypeId,
            sourceWorkDate: credit.sourceWorkDate,
            sourceNote: `Moved from ${names.from}`,
            amount: formatUnits(left),
            expiresOn: credit.expiresOn,
            creditedById: input.actor.userId,
          },
        });
    await tx.leaveBalanceLedger.create({
      data: {
        organizationId: input.toOrganizationId,
        membershipId: toId,
        leaveTypeId,
        amount: formatUnits(left),
        entryType: "comp_off",
        sourceType: known ? LEAVE_SOURCE_MOVE : COMP_OFF_SOURCE,
        sourceId: known ? `${moveId}:in:${target.id}` : target.id,
        note: `Moved from ${names.from}`,
        effectiveFrom: toDate(input.effectiveOn),
      },
    });
  }
};

/**
 * The new entity grants its own leave year as usual, then one adjustment brings the balance to
 * the days carried. The old entity gets the opposite entry, so coming back never counts them twice.
 */
const carryBalances = async (
  tx: Tx,
  input: MoveInput,
  toId: string,
  moveId: string,
  names: { from: string; to: string },
  balances: CarriedLeave[],
  matches: Map<string, string | null>,
  targets: Awaited<ReturnType<typeof checkedLeaveMatches>>["targets"],
) => {
  const carried = new Map<string, number>();
  const context = await loadCycleContext(tx, input.organizationId, input.membershipId);
  for (const row of balances) {
    const toLeaveTypeId = matches.get(row.leaveTypeId);
    if (!toLeaveTypeId || !row.given || !carries(input, row)) continue;
    carried.set(toLeaveTypeId, (carried.get(toLeaveTypeId) ?? 0) + parseUnits(row.days));
    const leaveType = await tx.leaveType.findUniqueOrThrow({ where: { id: row.leaveTypeId } });
    const left = await balanceSummary(tx, {
      organizationId: input.organizationId,
      membershipId: input.membershipId,
      leaveType,
      date: dayBefore(input.effectiveOn),
      context,
    });
    if (parseUnits(left.balance) !== 0) {
      await tx.leaveBalanceLedger.create({
        data: {
          organizationId: input.organizationId,
          membershipId: input.membershipId,
          leaveTypeId: row.leaveTypeId,
          amount: formatUnits(-parseUnits(left.balance)),
          entryType: "adjustment",
          sourceType: LEAVE_SOURCE_MOVE,
          sourceId: `${moveId}:${row.leaveTypeId}`,
          note: `Moved to ${names.to}`,
          effectiveFrom: toDate(dayBefore(input.effectiveOn)),
          createdByUserId: input.actor.userId,
        },
      });
    }
  }
  for (const [leaveTypeId, days] of carried) {
    const own = await balanceSummary(tx, {
      organizationId: input.toOrganizationId,
      membershipId: toId,
      leaveType: targets.get(leaveTypeId)!,
      date: input.effectiveOn,
    });
    const difference = days - parseUnits(own.balance);
    if (difference === 0) continue;
    await tx.leaveBalanceLedger.create({
      data: {
        organizationId: input.toOrganizationId,
        membershipId: toId,
        leaveTypeId,
        amount: formatUnits(difference),
        entryType: "adjustment",
        sourceType: LEAVE_SOURCE_MOVE,
        sourceId: `${moveId}:${leaveTypeId}`,
        note: `Balance carried from ${names.from}: ${Number(formatUnits(days))} days`,
        effectiveFrom: toDate(input.effectiveOn),
        createdByUserId: input.actor.userId,
      },
    });
  }
};

/**
 * After a reset every leave type starts at the yearly days given here. A first move already does;
 * someone coming back still has entries from their earlier time.
 */
const resetBalances = async (
  tx: Tx,
  input: MoveInput,
  toId: string,
  moveId: string,
  fromName: string,
  targets: Awaited<ReturnType<typeof checkedLeaveMatches>>["targets"],
) => {
  const owner = { organizationId: input.toOrganizationId, membershipId: toId };
  const types = [...targets.values()].filter((type) => !type.compOff);
  const context = await loadCycleContext(tx, owner.organizationId, toId);
  const yearly = await effectiveAllowances(
    tx,
    owner.organizationId,
    context,
    types.map((type) => type.id),
  );
  for (const leaveType of types) {
    const own = await balanceSummary(tx, {
      ...owner,
      leaveType,
      date: input.effectiveOn,
      context,
    });
    const difference = parseUnits(yearly.get(leaveType.id) ?? 0) - parseUnits(own.balance);
    if (difference === 0) continue;
    await tx.leaveBalanceLedger.create({
      data: {
        ...owner,
        leaveTypeId: leaveType.id,
        amount: formatUnits(difference),
        entryType: "adjustment",
        sourceType: LEAVE_SOURCE_MOVE,
        sourceId: `${moveId}:${leaveType.id}`,
        note: `Leave started again after the move from ${fromName}`,
        effectiveFrom: toDate(input.effectiveOn),
        createdByUserId: input.actor.userId,
      },
    });
  }
};

/** Attendance from the first day in the new entity, with its punches and corrections. */
const moveAttendance = async (
  tx: Tx,
  input: MoveInput,
  toId: string,
  leaves: Array<{ oldId: string; id: string }>,
) => {
  const from = { organizationId: input.organizationId, membershipId: input.membershipId };
  const to = { organizationId: input.toOrganizationId, membershipId: toId };
  const records = await tx.attendanceRecord.findMany({
    where: { ...from, workDate: { gte: toDate(input.effectiveOn) } },
    select: { id: true, workDate: true },
    orderBy: { workDate: "asc" },
  });
  const ids = records.map((row) => row.id);
  const corrections = await tx.attendanceRegularizationRequest.findMany({
    where: { attendanceRecordId: { in: ids } },
    select: { id: true },
  });
  if (ids.length) {
    await tx.attendanceRecord.updateMany({
      where: { id: { in: ids } },
      data: { ...to, shiftTypeId: input.shiftTypeId },
    });
    await tx.attendanceSegment.updateMany({
      where: { attendanceRecordId: { in: ids } },
      data: { organizationId: to.organizationId },
    });
    await tx.attendanceCorrectionHistory.updateMany({
      where: { attendanceRecordId: { in: ids } },
      data: to,
    });
    await tx.attendanceRegularizationRequest.updateMany({
      where: { attendanceRecordId: { in: ids } },
      data: to,
    });
    await tx.requestIndex.updateMany({
      where: { sourceType: "regularization", sourceId: { in: corrections.map((row) => row.id) } },
      data: to,
    });
    for (const leave of leaves) {
      await tx.attendanceRecord.updateMany({
        where: { id: { in: ids }, leaveRequestId: leave.oldId },
        data: { leaveRequestId: leave.id },
      });
    }
    await tx.attendanceRecord.updateMany({
      where: {
        id: { in: ids },
        leaveRequestId: { not: null },
        NOT: { leaveRequestId: { in: leaves.map((leave) => leave.id) } },
      },
      data: { leaveRequestId: null },
    });
  }
  return records.at(-1) ? dateKey(records.at(-1)!.workDate) : null;
};

/** Raw punches carry a time, not a day, so they follow the entity's own calendar day. */
const movePunches = async (tx: Tx, input: MoveInput, toId: string, timeZone: string) => {
  const punches = await tx.attendancePunch.findMany({
    where: {
      organizationId: input.organizationId,
      membershipId: input.membershipId,
      punchedAt: { gte: toDate(dayBefore(input.effectiveOn)) },
    },
    select: { id: true, punchedAt: true },
  });
  for (const punch of punches) {
    if (todayInTimeZone(timeZone, punch.punchedAt) < input.effectiveOn) continue;
    await tx.attendancePunch.update({
      where: { id: punch.id },
      data: {
        organizationId: input.toOrganizationId,
        membershipId: toId,
        dedupeKey: `${toId}:${punch.punchedAt.toISOString()}`,
      },
    });
  }
};

/** Frees the device ids here and takes them in the new entity where nobody else has them. */
const moveBiometric = async (tx: Tx, input: MoveInput, toId: string) => {
  const mappings = await tx.biometricUserMapping.findMany({
    where: { organizationId: input.organizationId, membershipId: input.membershipId },
    select: { id: true, deviceUserId: true },
  });
  if (!mappings.length) return "none" as const;
  await tx.biometricUserMapping.deleteMany({
    where: { id: { in: mappings.map((row) => row.id) } },
  });
  const taken = await tx.biometricUserMapping.findMany({
    where: {
      organizationId: input.toOrganizationId,
      deviceUserId: { in: mappings.map((row) => row.deviceUserId) },
    },
    select: { deviceUserId: true, membershipId: true },
  });
  const free = mappings.filter(
    (row) => !taken.some((other) => other.deviceUserId === row.deviceUserId),
  );
  if (free.length) {
    await tx.biometricUserMapping.createMany({
      data: free.map((row) => ({
        organizationId: input.toOrganizationId,
        membershipId: toId,
        deviceUserId: row.deviceUserId,
      })),
    });
  }
  const mine = taken.filter((row) => row.membershipId === toId).length;
  return free.length + mine === mappings.length ? ("moved" as const) : ("map_again" as const);
};

/**
 * The old entity's payslips keep their plan and its instalments, so nothing issued changes; its
 * payroll stops including the person after the last month. The rest continues here.
 */
const moveRecurring = async (
  tx: Tx,
  input: MoveInput,
  toId: string,
  currencies: { from: string | null; to: string | null },
) => {
  const plans = await tx.payrollRecurringAdjustment.findMany({
    where: {
      entityId: input.organizationId,
      membershipId: input.membershipId,
      stoppedAt: null,
    },
  });
  // Someone coming back starts from the plan they bring, not the one they left with.
  // shortcut: a draft for their old last month loses its line when recalculated, keep the plan
  // open until that month is settled if people move back within a month.
  await tx.payrollRecurringAdjustment.updateMany({
    where: { entityId: input.toOrganizationId, membershipId: toId, stoppedAt: null },
    data: { stoppedAt: new Date() },
  });
  if (!plans.length) return 0;
  const [lines, lastPayslip] = await Promise.all([
    tx.payslipAdjustment.findMany({
      where: {
        recurringId: { in: plans.map((plan) => plan.id) },
        amount: { gt: 0 },
        payslip: { status: { not: "skipped" } },
      },
      select: { recurringId: true, instalments: true },
    }),
    tx.payslip.findFirst({
      where: { entityId: input.organizationId, membershipId: input.membershipId },
      orderBy: { run: { periodStart: "desc" } },
      select: { run: { select: { periodYear: true, periodMonth: true } } },
    }),
  ]);
  const old = {
    lastPayslipMonth: lastPayslip
      ? periodKey(lastPayslip.run.periodYear, lastPayslip.run.periodMonth)
      : null,
    lastMonth: dayBefore(input.effectiveOn).slice(0, 7),
  };
  const left = plans.flatMap((plan) => {
    const taken = lines
      .filter((line) => line.recurringId === plan.id)
      .reduce((total, line) => total + (line.instalments ?? 1), 0);
    const rest = instalmentsAfterMove(plan, { ...old, taken });
    return rest ? [{ plan, rest }] : [];
  });
  // An amount in another currency would be a different amount, so HR sets those up again.
  if (left.length && currencies.from !== currencies.to) return left.length;
  await tx.payrollRecurringAdjustment.createMany({
    data: left.map(({ plan, rest }) => ({
      entityId: input.toOrganizationId,
      membershipId: toId,
      kind: plan.kind,
      label: plan.label,
      amount: plan.amount,
      taxable: plan.taxable,
      ...rest,
      createdByUserId: input.actor.userId,
    })),
  });
  return 0;
};

export class MoveBlockedError extends HttpError {
  constructor(readonly blockers: OffboardBlocker[]) {
    super(409, blockers[0]?.detail ?? "This person cannot be moved yet.");
  }
}

/**
 * Moves one person from the signed-in entity to another. All of it happens in one transaction:
 * payroll of both entities is locked first, then the person, and every check runs again before
 * anything is written.
 */
export const moveEmployee = async (input: MoveInput) => {
  await assertEligibleManager(input);
  const moveId = randomUUID();
  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      // The same order for every move, so two opposite moves cannot wait on each other.
      for (const entityId of [input.organizationId, input.toOrganizationId].toSorted()) {
        await lockPayrollRuns(tx, entityId);
      }
      await lockAttendanceMembership(tx, input.organizationId, input.membershipId);

      if (input.scheduledMoveId) {
        const claimed = await tx.scheduledMove.updateMany({
          where: { id: input.scheduledMoveId, status: "scheduled" },
          data: { status: "done", pendingKey: null, failure: null },
        });
        if (!claimed.count) throw new HttpError(409, "This move is no longer scheduled.");
      }
      const { member, entity, existing, blockers, leaves, lastDay, future } = await loadMove(
        tx,
        input,
      );
      if (future) throw new HttpError(409, "Their first day there has not started yet.");
      if (blockers.length) throw new MoveBlockedError(blockers);
      const names = { from: member.organization.name, to: entity.name };
      const placement = await checkedPlacement(tx, input, member, existing);

      const released = await releasedLeaveRows(tx, member, leaves, input.effectiveOn);
      const balances = await balancesOnLastDay(tx, member, lastDay, released);
      const { matches, targets } = await checkedLeaveMatches(tx, input, balances, leaves);

      const created = await switchEmployment(tx, input, member, existing, placement);
      const toId = created.id;
      await tx.employeeMove.create({
        data: {
          id: moveId,
          userId: member.userId,
          fromMembershipId: member.id,
          fromOrganizationId: input.organizationId,
          toMembershipId: toId,
          toOrganizationId: entity.id,
          effectiveOn: toDate(input.effectiveOn),
          createdByUserId: input.actor.userId,
        },
      });
      await copyProfile(tx, input, member, toId);
      await syncMembershipProfileComplete(tx, {
        id: toId,
        userId: member.userId,
        roleSlug: MEMBER_ROLE_SLUG,
        isEmployed: true,
      });

      const leave = await moveLeave(tx, input, names, leaves);
      await moveCompOff(tx, input, toId, moveId, names, matches);
      await carryBalances(tx, input, toId, moveId, names, balances, matches, targets);
      if (input.leaveMode === "reset") {
        await resetBalances(tx, input, toId, moveId, names.from, targets);
      }
      const newLeaves = await leave.createIn(toId, matches);

      const lastRecord = await moveAttendance(tx, input, toId, newLeaves);
      await movePunches(tx, input, toId, member.organization.timezone?.trim() || "Asia/Kolkata");
      const lastTouched = [lastRecord, ...newLeaves.map((row) => row.endDate)]
        .filter((day): day is string => Boolean(day))
        .toSorted()
        .at(-1);
      if (lastTouched) {
        await recomputeAttendanceRange(tx, {
          organizationId: entity.id,
          membershipId: toId,
          startDate: input.effectiveOn,
          endDate: lastTouched,
        });
      }
      const biometric = await moveBiometric(tx, input, toId);
      const repeatingLeftBehind = await moveRecurring(tx, input, toId, {
        from: member.organization.currency || "INR",
        to: entity.currency || "INR",
      });

      const personName = actorDisplayName(member.user) || "an employee";
      const audit = {
        actorUserId: input.actor.userId,
        actorName: input.actor.name,
        action: "EMPLOYEE_MOVED",
        entityType: "membership",
        module: "operations",
        feature: "employee_records",
        metadata: { moveId, effectiveOn: input.effectiveOn, from: names.from, to: names.to },
      };
      await writeAuditLog(tx, {
        ...audit,
        organizationId: input.organizationId,
        entityId: member.id,
        description: `Moved ${personName} to ${names.to} from ${input.effectiveOn}.`,
      });
      await writeAuditLog(tx, {
        ...audit,
        organizationId: entity.id,
        entityId: toId,
        description: `${personName} moved here from ${names.from} from ${input.effectiveOn}.`,
      });
      return {
        moveId,
        personName,
        userId: member.userId,
        fromEntityName: names.from,
        toMembershipId: toId,
        toEntity: entity,
        employeeNumber: placement.employeeNumber,
        biometric,
        /** Repeating items not carried because the two entities use different currencies. */
        repeatingLeftBehind,
        leaveIds: { from: leave.changedIds, to: newLeaves.map((row) => row.id) },
      };
    }, MOVE_TX);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "P2002" || code === "P2034") {
      throw new HttpError(409, "This person was just changed by someone else. Check again.");
    }
    throw error;
  }

  const { leaveIds, ...moved } = result;
  await Promise.all([
    reindexRequestSources(input.organizationId, "leave", leaveIds.from),
    reindexRequestSources(input.toOrganizationId, "leave", leaveIds.to),
  ]);
  void notifyEmployeeMoved({
    moveId,
    organizationId: input.toOrganizationId,
    membershipId: moved.toMembershipId,
    userId: moved.userId,
    employeeName: moved.personName,
    fromEntityName: moved.fromEntityName,
    effectiveOn: input.effectiveOn,
    movedBy: input.actor.name,
    needsBiometricMapping: moved.biometric === "map_again",
    repeatingLeftBehind: moved.repeatingLeftBehind,
  });
  return { ...moved, effectiveOn: input.effectiveOn };
};
