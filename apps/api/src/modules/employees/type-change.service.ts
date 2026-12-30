import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { toDate, todayInTimeZone } from "../../lib/date-only.js";
import {
  DEACTIVATED_EMPLOYMENT_STATUS,
  type OffboardBlocker,
} from "../../lib/employee-offboard.js";
import { FIRST_DAY_SELECT, firstDayHere } from "../../lib/employment-history.js";
import { HttpError } from "../../lib/http.js";
import { resolveOrgStructureIds } from "../../lib/org-structure.js";
import { type Prisma, prisma } from "../../lib/prisma.js";
import { moduleEnabled } from "../../middleware/module-enabled.js";
import { recomputeAttendanceRange } from "../attendance/attendance-day-engine.js";
import { lockAttendanceMembership } from "../attendance/attendance-punch-lock.js";
import { readNoticePolicyRules } from "../exit/notice-policy-rules.js";
import { getOrSeedNoticePolicy } from "../exit/notice-policy.service.js";
import { LEAVE_SOURCE_TYPE_CHANGE } from "../leave/leave.constants.js";
import { leaveCycleFor } from "../leave/leave-cycle.js";
import {
  balanceSummary,
  effectiveAllowances,
  isFemaleGender,
  isMaternityLeaveType,
} from "../leave/leave.service.js";
import { formatUnits, parseUnits } from "../leave/leave-units.js";
import { formatDay } from "../notifications/events/format.js";
import { notifyTypeChanged } from "../notifications/events/employment-change.js";
import { lockPayrollRuns } from "../payroll/payroll-run.service.js";
import { splitLeave } from "./move.rules.js";
import { daysOf } from "./move.service.js";
import { changeDateProblem, leaveAfterChange } from "./type-change.rules.js";

type Tx = Prisma.TransactionClient;

/** A late change replays attendance from its date, like a move. */
const CHANGE_TX = { timeout: 120_000, maxWait: 15_000 } as const;

const dateKey = (value: Date) => value.toISOString().slice(0, 10);

export type LeaveTarget = { leaveTypeId: string; toLeaveTypeId: string | null };

export type ChangeInput = {
  organizationId: string;
  membershipId: string;
  effectiveOn: string;
  employmentType: string;
  /** Null keeps the job title. */
  designationId: string | null;
  leaveTreatment: "carry" | "reset";
  leaveTargets: LeaveTarget[];
};

type Actor = { userId: string; name: string | null };

export type Snapshot = {
  type: string | null;
  department: string | null;
  jobTitle: string | null;
  shift: string | null;
};

const memberSelect = {
  id: true,
  userId: true,
  isEmployed: true,
  employmentStatus: true,
  employmentType: true,
  departmentId: true,
  designationId: true,
  shiftTypeId: true,
  lastWorkingDay: true,
  ...FIRST_DAY_SELECT,
  department: { select: { name: true } },
  designation: { select: { name: true } },
  shiftType: { select: { name: true } },
  profile: { select: { gender: true } },
  user: { select: { firstName: true, lastName: true } },
  organization: { select: { timezone: true } },
} satisfies Prisma.MembershipSelect;

/** What each leave type becomes. Comp off is left out: it was earned and keeps its own expiry. */
const loadLeave = async (
  db: Tx,
  input: ChangeInput,
  member: Prisma.MembershipGetPayload<{ select: typeof memberSelect }>,
  designationId: string | null,
  blockers: OffboardBlocker[],
) => {
  const owner = { organizationId: input.organizationId, membershipId: input.membershipId };
  const types = (
    await db.leaveType.findMany({
      where: { organizationId: input.organizationId, status: "active", compOff: false },
      orderBy: { name: "asc" },
    })
  ).filter((type) => !isMaternityLeaveType(type) || isFemaleGender(member.profile?.gender));
  if (!types.length) return [];
  const ids = types.map((type) => type.id);
  const next = { designationId, employmentType: input.employmentType };
  const [before, after, setUp, leaves] = await Promise.all([
    effectiveAllowances(db, input.organizationId, { ...member, membershipId: member.id }, ids),
    effectiveAllowances(db, input.organizationId, { ...next, membershipId: member.id }, ids),
    // Without a person, so days carried from another entity do not count as a setup.
    effectiveAllowances(db, input.organizationId, { ...next, membershipId: "" }, ids),
    db.leaveRequest.findMany({
      where: {
        ...owner,
        status: { in: ["pending", "approved"] },
        endDate: { gte: toDate(input.effectiveOn) },
      },
    }),
  ]);
  if (!setUp.size) {
    blockers.push({
      id: "no_leave_days",
      label: `No leave days for ${input.employmentType}`,
      detail: "Set the yearly leave days for this employee type or job role first.",
    });
  }
  const pending = leaves.filter((leave) => leave.status === "pending").length;
  if (pending) {
    blockers.push({
      id: "pending_leave",
      label: "Pending leave",
      detail: `Approve or reject ${pending} leave ${pending === 1 ? "request" : "requests"} from ${formatDay(input.effectiveOn)} on first.`,
      count: pending,
    });
  }

  const rows = [];
  for (const type of types) {
    const oldDays = before.get(type.id);
    const newDays = after.get(type.id);
    if (oldDays === undefined && newDays === undefined) continue;
    const { balance, cycle } = await balanceSummary(db, {
      ...owner,
      leaveType: type,
      date: input.effectiveOn,
    });
    let bookedFrom = 0;
    let booked = false;
    for (const leave of leaves) {
      if (leave.status !== "approved" || leave.leaveTypeId !== type.id) continue;
      booked = true;
      const range = {
        startDate: dateKey(leave.startDate),
        endDate: dateKey(leave.endDate),
        startHalfDay: leave.startHalfDay,
        endHalfDay: leave.endHalfDay,
      };
      // A leave counts in the leave year it starts in.
      if (!cycle || range.startDate < cycle.start || range.startDate > cycle.end) continue;
      const stays = splitLeave(range, input.effectiveOn)?.stays;
      const kept = stays ? parseUnits(await daysOf(db, input.organizationId, member.id, stays)) : 0;
      bookedFrom += parseUnits(leave.dayCount) - kept;
    }
    const ends = newDays === undefined;
    if (ends && booked) {
      blockers.push({
        id: "booked_leave",
        label: `${type.name} is booked`,
        detail: `${input.employmentType} does not have ${type.name}. Cancel the approved leave from ${formatDay(input.effectiveOn)} on first.`,
      });
    }
    const left = parseUnits(balance);
    rows.push({
      type,
      balance: left,
      ends,
      needsTarget: ends && input.leaveTreatment === "carry" && left !== 0,
      after: ends
        ? 0
        : leaveAfterChange({
            treatment: input.leaveTreatment,
            balance: left,
            oldDays: oldDays === undefined ? null : parseUnits(oldDays),
            newDays: parseUnits(newDays),
            bookedFrom,
            carryForward: type.carryForward,
            maxCarryForward:
              type.maxCarryForward === null ? null : parseUnits(type.maxCarryForward),
          }),
    });
  }

  const targets = new Map(input.leaveTargets.map((row) => [row.leaveTypeId, row.toLeaveTypeId]));
  for (const row of rows.filter((item) => item.needsTarget)) {
    const toId = targets.get(row.type.id);
    if (toId === null) continue;
    const target = rows.find((item) => item.type.id === toId && !item.ends);
    if (target) target.after += row.balance;
    else {
      blockers.push({
        id: "leave_target",
        label: `Choose what happens to ${row.type.name}`,
        detail: `${input.employmentType} does not have ${row.type.name}. Move its balance to another leave type, or do not carry it.`,
      });
    }
  }
  return rows;
};

/**
 * Everything a change does and what blocks it, worked out from what is stored now. `applying` is a
 * saved change whose day has come: of the date rules, only the payroll ones are checked again.
 */
const loadChange = async (db: Tx, input: ChangeInput, applying?: string) => {
  const { organizationId, membershipId, effectiveOn } = input;
  const member = await db.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: memberSelect,
  });
  if (!member) throw new HttpError(404, "Person not found.");
  const today = todayInTimeZone(member.organization.timezone?.trim() || "Asia/Kolkata");
  const blockers: OffboardBlocker[] = [];
  const block = (id: string, label: string, detail: string) => blockers.push({ id, label, detail });

  const [type, structure, waiting, waitingMove, leaveOn, attendanceOn] = await Promise.all([
    db.employeeType.findFirst({
      where: { organizationId, name: input.employmentType },
      select: { name: true, defaultShiftType: { select: { id: true, name: true, status: true } } },
    }),
    input.designationId
      ? resolveOrgStructureIds(db, organizationId, { designationId: input.designationId })
      : null,
    db.employmentChange.findFirst({
      where: { membershipId, status: "scheduled", ...(applying ? { id: { not: applying } } : {}) },
      select: { effectiveOn: true, employmentType: true },
    }),
    db.scheduledMove.findFirst({
      where: { membershipId, status: "scheduled" },
      select: { effectiveOn: true, toOrganization: { select: { name: true } } },
    }),
    moduleEnabled(organizationId, "leave"),
    moduleEnabled(organizationId, "attendance"),
  ]);

  if (!member.isEmployed || member.employmentStatus === DEACTIVATED_EMPLOYMENT_STATUS) {
    block("not_employed", "Not a current employee", "Only a current employee's type can change.");
  } else if (member.lastWorkingDay && dateKey(member.lastWorkingDay) < effectiveOn) {
    block(
      "leaving",
      "They are leaving",
      `Their last working day is ${formatDay(member.lastWorkingDay)}, before this change starts.`,
    );
  }
  if (!type) {
    block(
      "type_missing",
      "Employee type not found",
      `${input.employmentType} is not an employee type in this entity.`,
    );
  } else if (type.name === member.employmentType) {
    block("same_type", "Same employee type", `They are already ${type.name}.`);
  }
  if (waiting) {
    block(
      "change_scheduled",
      "A change is already scheduled",
      `They become ${waiting.employmentType} on ${formatDay(waiting.effectiveOn)}. Cancel that change first.`,
    );
  }
  if (waitingMove) {
    block(
      "move_scheduled",
      "A move is scheduled",
      `They move to ${waitingMove.toOrganization.name} on ${formatDay(waitingMove.effectiveOn)}. Cancel that move first.`,
    );
  }

  // Payroll can be settled or locked after a change is saved, so these run again on the day.
  const [settled, lock, last] = await Promise.all([
    db.payslip.findFirst({
      where: {
        entityId: organizationId,
        membershipId,
        status: { in: ["finalized", "published"] },
      },
      orderBy: { run: { periodEnd: "desc" } },
      select: { run: { select: { periodEnd: true } } },
    }),
    db.payrollPeriodLock.findFirst({
      where: {
        organizationId,
        locked: true,
        startDate: { lte: toDate(effectiveOn > today ? effectiveOn : today) },
        endDate: { gte: toDate(effectiveOn) },
      },
      select: { periodName: true },
    }),
    applying
      ? null
      : db.employmentChange.findFirst({
          where: { organizationId, membershipId, status: "applied" },
          orderBy: { effectiveOn: "desc" },
          select: { effectiveOn: true },
        }),
  ]);
  const firstDay = applying ? null : firstDayHere(member);
  const problem = changeDateProblem({
    effectiveOn,
    today,
    firstDayHere: firstDay ? dateKey(firstDay) : null,
    leaveYearStart: applying
      ? null
      : (leaveCycleFor(member.joinedOn ? dateKey(member.joinedOn) : null, today)?.start ?? null),
    lastSettledDay: settled ? dateKey(settled.run.periodEnd) : null,
    lastChangeOn: last ? dateKey(last.effectiveOn) : null,
  });
  if (problem) block("change_date", "Start date", problem);
  if (lock) {
    block(
      "locked_period",
      `${lock.periodName} is locked`,
      "Unlock that payroll period, or choose a date after it.",
    );
  }

  if (structure && !structure.ok) block("job_title", "Job role", structure.message);
  const placement =
    structure?.ok && structure.designationId
      ? {
          departmentId: structure.departmentId ?? member.departmentId,
          designationId: structure.designationId,
        }
      : { departmentId: member.departmentId, designationId: member.designationId };
  const [department, designation] = await Promise.all([
    placement.departmentId
      ? db.department.findFirst({
          where: { id: placement.departmentId, organizationId },
          select: { name: true },
        })
      : null,
    placement.designationId
      ? db.designation.findFirst({
          where: { id: placement.designationId, organizationId },
          select: { name: true },
        })
      : null,
  ]);

  const shift = type?.defaultShiftType?.status === "active" ? type.defaultShiftType : null;
  if (type && !shift && attendanceOn) {
    block(
      "no_shift",
      `No shift for ${type.name}`,
      "Choose an active shift for this employee type under Configuration, Shifts first.",
    );
  }
  const leave = leaveOn
    ? await loadLeave(db, input, member, placement.designationId, blockers)
    : [];

  const before: Snapshot = {
    type: member.employmentType,
    department: member.department?.name ?? null,
    jobTitle: member.designation?.name ?? null,
    shift: member.shiftType?.name ?? null,
  };
  const after: Snapshot = {
    type: input.employmentType,
    department: department?.name ?? null,
    jobTitle: designation?.name ?? null,
    shift: shift?.name ?? (type && attendanceOn ? null : before.shift),
  };
  return {
    member,
    today,
    future: effectiveOn > today,
    blockers,
    before,
    after,
    leave,
    placement: { ...placement, shiftTypeId: shift?.id ?? member.shiftTypeId },
  };
};

const noticeDays = async (organizationId: string, types: Array<string | null>) => {
  const [policy, rows] = await Promise.all([
    getOrSeedNoticePolicy(organizationId),
    prisma.employeeType.findMany({
      where: { organizationId, name: { in: types.filter((name) => name !== null) } },
      select: { id: true, name: true },
    }),
  ]);
  const rules = readNoticePolicyRules(policy.rulesJson);
  return types.map((name) => {
    const id = rows.find((row) => row.name === name)?.id;
    return rules.find((rule) => rule.employeeTypeId === id)?.noticeDays ?? policy.defaultNoticeDays;
  });
};

/** What the change would do and what blocks it. Changes nothing. */
export const loadChangeReview = async (input: ChangeInput) => {
  const change = await prisma.$transaction((tx) => loadChange(tx, input), CHANGE_TX);
  const [before, after] = await noticeDays(input.organizationId, [
    change.before.type,
    change.after.type,
  ]);
  return {
    future: change.future,
    blockers: change.blockers,
    before: change.before,
    after: change.after,
    noticeDays: { before: before!, after: after! },
    leave: change.leave.map((row) => ({
      leaveTypeId: row.type.id,
      name: row.type.name,
      balance: formatUnits(row.balance),
      after: formatUnits(row.after),
      ends: row.ends,
      needsTarget: row.needsTarget,
    })),
  };
};

export class ChangeBlockedError extends HttpError {
  constructor(readonly blockers: OffboardBlocker[]) {
    super(409, blockers[0]?.detail ?? "This change cannot be made yet.");
  }
}

/** Writes the change. The person is locked and everything was just worked out in this transaction. */
const carryOut = async (
  tx: Tx,
  changeId: string,
  input: ChangeInput,
  change: Awaited<ReturnType<typeof loadChange>>,
  actor: Actor,
) => {
  const owner = { organizationId: input.organizationId, membershipId: input.membershipId };
  await tx.membership.update({
    where: { id: input.membershipId },
    data: { employmentType: input.employmentType, ...change.placement },
  });
  for (const row of change.leave) {
    const own = await balanceSummary(tx, {
      ...owner,
      leaveType: row.type,
      date: input.effectiveOn,
    });
    const difference = row.after - parseUnits(own.balance);
    if (difference === 0) continue;
    await tx.leaveBalanceLedger.create({
      data: {
        ...owner,
        leaveTypeId: row.type.id,
        amount: formatUnits(difference),
        entryType: "adjustment",
        sourceType: LEAVE_SOURCE_TYPE_CHANGE,
        sourceId: `${changeId}:${row.type.id}`,
        note: `Employee type changed to ${input.employmentType}`,
        effectiveFrom: toDate(input.effectiveOn),
        createdByUserId: actor.userId,
      },
    });
  }
  if (!change.future && change.placement.shiftTypeId !== change.member.shiftTypeId) {
    await recomputeAttendanceRange(tx, {
      ...owner,
      startDate: input.effectiveOn,
      endDate: change.today,
    });
  }
  const name = actorDisplayName(change.member.user) || "an employee";
  await writeAuditLog(tx, {
    organizationId: input.organizationId,
    actorUserId: actor.userId,
    actorName: actor.name,
    action: "UPDATE",
    entityType: "membership",
    entityId: input.membershipId,
    module: "operations",
    feature: "employee_records",
    description: `Changed the employee type of ${name} from ${change.before.type ?? "not set"} to ${input.employmentType} from ${input.effectiveOn}.`,
    metadata: {
      changeId,
      effectiveOn: input.effectiveOn,
      leaveTreatment: input.leaveTreatment,
      before: change.before,
      after: change.after,
    },
  });
  return {
    status: "applied",
    pendingKey: null,
    failure: null,
    appliedAt: new Date(),
    before: change.before,
    after: change.after,
  };
};

const notifyApplied = (
  changeId: string,
  input: ChangeInput,
  change: Awaited<ReturnType<typeof loadChange>>,
) =>
  void notifyTypeChanged({
    changeId,
    organizationId: input.organizationId,
    membershipId: input.membershipId,
    userId: change.member.userId,
    employeeName: actorDisplayName(change.member.user) || "An employee",
    from: change.before.type,
    to: input.employmentType,
    effectiveOn: input.effectiveOn,
  });

const conflict = (error: unknown) => {
  const code = (error as { code?: string }).code;
  return code === "P2002" || code === "P2034"
    ? new HttpError(409, "This person was just changed by someone else. Check again.")
    : error;
};

/** Applies the change at once, or keeps it for its date. Nothing is saved while something blocks it. */
export const saveChange = async (input: ChangeInput & { reason: string; actor: Actor }) => {
  try {
    const { saved, change } = await prisma.$transaction(async (tx) => {
      await lockPayrollRuns(tx, input.organizationId);
      await lockAttendanceMembership(tx, input.organizationId, input.membershipId);
      const loaded = await loadChange(tx, input);
      if (loaded.blockers.length) throw new ChangeBlockedError(loaded.blockers);
      const row = await tx.employmentChange.create({
        data: {
          organizationId: input.organizationId,
          membershipId: input.membershipId,
          effectiveOn: toDate(input.effectiveOn),
          pendingKey: input.membershipId,
          employmentType: input.employmentType,
          designationId: input.designationId,
          leaveTreatment: input.leaveTreatment,
          leaveTargets: input.leaveTargets,
          reason: input.reason,
          createdByUserId: input.actor.userId,
        },
      });
      if (!loaded.future) {
        await tx.employmentChange.update({
          where: { id: row.id },
          data: await carryOut(tx, row.id, input, loaded, input.actor),
        });
      } else {
        await writeAuditLog(tx, {
          organizationId: input.organizationId,
          actorUserId: input.actor.userId,
          actorName: input.actor.name,
          action: "SCHEDULE",
          entityType: "membership",
          entityId: input.membershipId,
          module: "operations",
          feature: "employee_records",
          description: `Scheduled ${actorDisplayName(loaded.member.user) || "an employee"} to become ${input.employmentType} from ${input.effectiveOn}.`,
        });
      }
      return { saved: row, change: loaded };
    }, CHANGE_TX);
    if (!change.future) notifyApplied(saved.id, input, change);
    return {
      changeId: saved.id,
      scheduled: change.future,
      personName: actorDisplayName(change.member.user) || "This employee",
    };
  } catch (error) {
    throw conflict(error);
  }
};

/** Applies a saved change whose day has come. Does nothing if it was applied or cancelled already. */
export const applyChange = async (changeId: string) => {
  const found = await prisma.employmentChange.findUnique({ where: { id: changeId } });
  if (!found) return;
  try {
    const applied = await prisma.$transaction(async (tx) => {
      await lockPayrollRuns(tx, found.organizationId);
      await lockAttendanceMembership(tx, found.organizationId, found.membershipId);
      const row = await tx.employmentChange.findUniqueOrThrow({ where: { id: changeId } });
      if (row.status !== "scheduled") return null;
      const input: ChangeInput = {
        organizationId: row.organizationId,
        membershipId: row.membershipId,
        effectiveOn: dateKey(row.effectiveOn),
        employmentType: row.employmentType,
        designationId: row.designationId,
        leaveTreatment: row.leaveTreatment as ChangeInput["leaveTreatment"],
        leaveTargets: row.leaveTargets as LeaveTarget[],
      };
      const change = await loadChange(tx, input, row.id);
      if (change.future) throw new HttpError(409, "This change has not started yet.");
      if (change.blockers.length) throw new ChangeBlockedError(change.blockers);
      const by = await tx.user.findUnique({
        where: { id: row.createdByUserId },
        select: { firstName: true, lastName: true, email: true },
      });
      const { count } = await tx.employmentChange.updateMany({
        where: { id: row.id, status: "scheduled" },
        data: await carryOut(tx, row.id, input, change, {
          userId: row.createdByUserId,
          name: by ? (actorDisplayName(by) ?? null) : null,
        }),
      });
      if (!count) throw new HttpError(409, "This change is no longer scheduled.");
      return { input, change };
    }, CHANGE_TX);
    if (applied) notifyApplied(changeId, applied.input, applied.change);
  } catch (error) {
    throw conflict(error);
  }
};
