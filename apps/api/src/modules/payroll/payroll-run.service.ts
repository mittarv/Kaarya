import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../lib/employee-offboard.js";
import { HttpError } from "../../lib/http.js";
import type { Prisma } from "../../lib/prisma.js";
import { holidayDatesInRange, workingDaysForOrg } from "../leave/leave.service.js";
import { appendEvent } from "./reimbursement-claim-helpers.js";
import { decimalToNumber, toDateOnly } from "./payroll.helpers.js";
import {
  calculatePayslip,
  earliestPayoutStart,
  payrollPeriod,
  type CompensationSlice,
  type StructureComponentType,
} from "./payslip-calc.js";
import {
  canApply,
  fiscalStartMonth,
  periodLabel,
  PAYSLIP_TRANSITIONS,
  unpaidLeaveByDate,
  type PayslipAction,
} from "./payroll-run.rules.js";

type Tx = Prisma.TransactionClient;

export type ExcludedMember = {
  membershipId: string;
  name: string;
  employeeNumber: string | null;
  reason: string;
};

export type PayrollRunRow = {
  id: string;
  entityId: string;
  periodYear: number;
  periodMonth: number;
  currency: string;
  excluded: unknown;
};

const toDate = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const endOfDay = (iso: string) => new Date(`${iso}T23:59:59.999Z`);

const fullName = (user: { firstName: string | null; lastName: string | null; email: string }) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.email;

const rosterSelect = {
  id: true,
  employeeNumber: true,
  employmentType: true,
  workLocation: true,
  joinedOn: true,
  lastWorkingDay: true,
  user: { select: { firstName: true, lastName: true, email: true } },
  department: { select: { name: true } },
  designation: { select: { name: true } },
} as const;

type RosterMember = Prisma.MembershipGetPayload<{ select: typeof rosterSelect }>;

/**
 * Employees on the roster at any point in the month. Admins who are not employees
 * never get a payslip; leavers do for the days they worked.
 */
const rosterForPeriod = (
  db: Tx,
  entityId: string,
  period: { start: string; end: string },
  membershipIds: string[] | null,
) =>
  db.membership.findMany({
    where: {
      organizationId: entityId,
      isEmployed: true,
      ...(membershipIds ? { id: { in: membershipIds } } : {}),
      AND: [
        { OR: [{ joinedOn: null }, { joinedOn: { lte: toDate(period.end) } }] },
        { OR: [{ lastWorkingDay: null }, { lastWorkingDay: { gte: toDate(period.start) } }] },
        {
          NOT: { employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS, lastWorkingDay: null },
        },
      ],
    },
    select: rosterSelect,
    orderBy: [{ employeeNumber: "asc" }, { createdAt: "asc" }],
  });

const employeeSnapshot = (member: RosterMember) => ({
  name: fullName(member.user),
  email: member.user.email,
  employeeNumber: member.employeeNumber,
  department: member.department?.name ?? null,
  designation: member.designation?.name ?? null,
  employmentType: member.employmentType,
  workLocation: member.workLocation,
  joinedOn: member.joinedOn ? toDateOnly(member.joinedOn) : null,
  lastWorkingDay: member.lastWorkingDay ? toDateOnly(member.lastWorkingDay) : null,
});

/** Serialize run work so two recalculations or actions never interleave. */
export const lockRun = async (tx: Tx, runId: string) => {
  await tx.$queryRawUnsafe(`SELECT id FROM hrms_ce_payroll_runs WHERE id = ? FOR UPDATE`, runId);
};

const QUEUED = "queued_for_payroll";
const PAYABLE_CLAIM_STATUSES = ["ready_for_payout", QUEUED];

/** Put claims a payslip no longer pays back on the payout queue. */
const releaseClaims = async (
  tx: Tx,
  payslipIds: string[],
  actorUserId: string,
  keepClaimIds: string[] = [],
) => {
  if (payslipIds.length === 0) return;
  const claims = await tx.reimbursementClaim.findMany({
    where: {
      payrollRecordId: { in: payslipIds },
      status: QUEUED,
      ...(keepClaimIds.length ? { id: { notIn: keepClaimIds } } : {}),
    },
    select: { id: true, amountApproved: true },
  });
  for (const claim of claims) {
    await tx.reimbursementClaim.update({
      where: { id: claim.id },
      data: { status: "ready_for_payout", payrollCycleId: null, payrollRecordId: null },
    });
    await appendEvent(tx, {
      claimId: claim.id,
      actorUserId,
      action: "payroll_release",
      fromStatus: QUEUED,
      toStatus: "ready_for_payout",
      amountApproved: decimalToNumber(claim.amountApproved),
      comment: "Removed from payroll.",
    });
  }
};

const claimForPayslip = async (
  tx: Tx,
  claim: {
    id: string;
    status: string;
    payrollRecordId: string | null;
    amountApproved: { toString(): string } | null;
  },
  payslipId: string,
  runId: string,
  actorUserId: string,
  label: string,
) => {
  if (claim.payrollRecordId === payslipId && claim.status === QUEUED) return;
  await tx.reimbursementClaim.update({
    where: { id: claim.id },
    data: { status: QUEUED, payrollCycleId: runId, payrollRecordId: payslipId },
  });
  await appendEvent(tx, {
    claimId: claim.id,
    actorUserId,
    action: "payroll_queue",
    fromStatus: claim.status,
    toStatus: QUEUED,
    amountApproved: decimalToNumber(claim.amountApproved),
    comment: `Added to ${label} payroll.`,
  });
};

const removeDraft = async (tx: Tx, payslipId: string, actorUserId: string) => {
  await releaseClaims(tx, [payslipId], actorUserId);
  await tx.payslip.delete({ where: { id: payslipId } });
};

const asStructureType = (value: string): StructureComponentType | null =>
  value === "earning" || value === "deduction" || value === "employer_contribution" ? value : null;

/**
 * Recalculate draft payslips (and create missing ones) for the run. Finalized,
 * published and skipped payslips are never touched. With `membershipIds`, only
 * those people are recalculated.
 */
export const calculateRun = async (
  tx: Tx,
  run: PayrollRunRow,
  options: { actorUserId: string; membershipIds?: string[] | null },
) => {
  const scope = options.membershipIds ?? null;
  const period = payrollPeriod(run.periodYear, run.periodMonth);
  const label = periodLabel(run.periodYear, run.periodMonth);
  const org = await tx.organization.findUniqueOrThrow({
    where: { id: run.entityId },
    select: { fiscalYearStartMonth: true },
  });

  const [roster, existing] = await Promise.all([
    rosterForPeriod(tx, run.entityId, period, scope),
    tx.payslip.findMany({
      where: { runId: run.id, ...(scope ? { membershipId: { in: scope } } : {}) },
      select: { id: true, membershipId: true, status: true, manualLopDays: true },
    }),
  ]);
  const existingByMember = new Map(existing.map((row) => [row.membershipId, row]));
  const rosterIds = new Set(roster.map((member) => member.id));

  for (const slip of existing) {
    if (slip.status === "draft" && !rosterIds.has(slip.membershipId)) {
      await removeDraft(tx, slip.id, options.actorUserId);
    }
  }

  const targets = roster.filter((member) => {
    const slip = existingByMember.get(member.id);
    return !slip || slip.status === "draft";
  });
  const targetIds = targets.map((member) => member.id);
  const draftIds = targets
    .map((member) => existingByMember.get(member.id)?.id)
    .filter((id): id is string => Boolean(id));

  const bucketStart = earliestPayoutStart(run.periodYear, run.periodMonth);
  const [compensations, leaves, holidays, workingDays, adjustments, claims] = await Promise.all([
    tx.employeeCompensation.findMany({
      where: {
        entityId: run.entityId,
        membershipId: { in: targetIds },
        effectiveFrom: { lte: toDate(period.end) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(bucketStart) } }],
      },
      include: { lines: { orderBy: { sortOrder: "asc" } } },
      orderBy: { effectiveFrom: "asc" },
    }),
    tx.leaveRequest.findMany({
      where: {
        organizationId: run.entityId,
        membershipId: { in: targetIds },
        status: "approved",
        leaveType: { paid: false },
        startDate: { lte: toDate(period.end) },
        endDate: { gte: toDate(period.start) },
      },
      select: {
        membershipId: true,
        startDate: true,
        endDate: true,
        startHalfDay: true,
        endHalfDay: true,
      },
    }),
    holidayDatesInRange(tx, run.entityId, period.start, period.end),
    workingDaysForOrg(tx, run.entityId),
    tx.payslipAdjustment.findMany({
      where: { payslipId: { in: draftIds } },
      orderBy: { createdAt: "asc" },
    }),
    tx.reimbursementClaim.findMany({
      where: {
        entityId: run.entityId,
        membershipId: { in: targetIds },
        status: { in: PAYABLE_CLAIM_STATUSES },
        currency: run.currency,
        OR: [{ readyForPayoutAt: null }, { readyForPayoutAt: { lte: endOfDay(period.end) } }],
        AND: [{ OR: [{ payrollRecordId: null }, { payrollRecordId: { in: draftIds } }] }],
      },
      include: { category: { select: { name: true, taxable: true } } },
      orderBy: { expenseDate: "asc" },
    }),
  ]);

  const groupBy = <T extends { membershipId: string }>(rows: T[]) => {
    const map = new Map<string, T[]>();
    for (const row of rows) {
      const list = map.get(row.membershipId) ?? [];
      list.push(row);
      map.set(row.membershipId, list);
    }
    return map;
  };
  const compensationsByMember = groupBy(compensations);
  const leavesByMember = groupBy(leaves);
  const claimsByMember = groupBy(claims);
  const adjustmentsBySlip = new Map<string, typeof adjustments>();
  for (const row of adjustments) {
    const list = adjustmentsBySlip.get(row.payslipId) ?? [];
    list.push(row);
    adjustmentsBySlip.set(row.payslipId, list);
  }

  const excluded: ExcludedMember[] = [];
  const now = new Date();
  for (const member of targets) {
    const slip = existingByMember.get(member.id) ?? null;
    const slices: CompensationSlice[] = (compensationsByMember.get(member.id) ?? []).map((row) => ({
      compensationId: row.id,
      effectiveFrom: toDateOnly(row.effectiveFrom),
      effectiveTo: row.effectiveTo ? toDateOnly(row.effectiveTo) : null,
      annualCtc: decimalToNumber(row.annualCtc) ?? 0,
      currency: row.currency,
      lines: row.lines.flatMap((line) => {
        const componentType = asStructureType(line.componentType);
        if (!componentType) return [];
        return [
          {
            componentId: line.componentId,
            name: line.componentNameSnapshot,
            componentType,
            annualAmount: decimalToNumber(line.annualAmount) ?? 0,
            taxable: line.taxable,
            payFrequency: line.payFrequency,
            sortOrder: line.sortOrder,
          },
        ];
      }),
    }));
    const memberClaims = claimsByMember.get(member.id) ?? [];
    const slipAdjustments = slip ? (adjustmentsBySlip.get(slip.id) ?? []) : [];
    const result = calculatePayslip({
      year: run.periodYear,
      month: run.periodMonth,
      fiscalYearStartMonth: fiscalStartMonth(org.fiscalYearStartMonth),
      joinedOn: member.joinedOn ? toDateOnly(member.joinedOn) : null,
      lastWorkingDay: member.lastWorkingDay ? toDateOnly(member.lastWorkingDay) : null,
      slices,
      unpaidLeave: unpaidLeaveByDate(
        (leavesByMember.get(member.id) ?? []).map((row) => ({
          startDate: toDateOnly(row.startDate),
          endDate: toDateOnly(row.endDate),
          startHalfDay: row.startHalfDay,
          endHalfDay: row.endHalfDay,
        })),
        { holidays, workingDays },
      ),
      manualLopDays: slip ? (decimalToNumber(slip.manualLopDays) ?? 0) : 0,
      adjustments: slipAdjustments.map((row) => ({
        id: row.id,
        kind: row.kind === "deduction" ? "deduction" : "earning",
        label: row.label,
        amount: decimalToNumber(row.amount) ?? 0,
        taxable: row.taxable,
      })),
      reimbursements: memberClaims.map((claim) => ({
        claimId: claim.id,
        label: `${claim.category.name} (${toDateOnly(claim.expenseDate)})`,
        amount: decimalToNumber(claim.amountApproved) ?? 0,
        taxable: claim.category.taxable,
      })),
    });

    if (!result.ok) {
      excluded.push({
        membershipId: member.id,
        name: fullName(member.user),
        employeeNumber: member.employeeNumber,
        reason: result.message,
      });
      if (slip) await removeDraft(tx, slip.id, options.actorUserId);
      continue;
    }

    const values = {
      currency: result.currency,
      daysInPeriod: result.daysInPeriod,
      employedDays: result.employedDays,
      unpaidLeaveDays: result.unpaidLeaveDays,
      manualLopDays: result.manualLopDays,
      unassignedDays: result.unassignedDays,
      paidDays: result.paidDays,
      monthlyCtc: result.monthlyCtc,
      grossEarnings: result.grossEarnings,
      totalDeductions: result.totalDeductions,
      reimbursementTotal: result.reimbursementTotal,
      employerContributions: result.employerContributions,
      lopAmount: result.lopAmount,
      netPay: result.netPay,
      employee: employeeSnapshot(member),
      notes: result.notes,
      calculatedAt: now,
    };
    const payslipId = slip
      ? (await tx.payslip.update({ where: { id: slip.id }, data: values })).id
      : (
          await tx.payslip.create({
            data: {
              ...values,
              runId: run.id,
              entityId: run.entityId,
              membershipId: member.id,
              status: "draft",
            },
          })
        ).id;

    await tx.payslipItem.deleteMany({ where: { payslipId } });
    await tx.payslipItem.createMany({
      data: result.items.map((item) => ({ ...item, payslipId })),
    });

    await releaseClaims(
      tx,
      [payslipId],
      options.actorUserId,
      memberClaims.map((claim) => claim.id),
    );
    for (const claim of memberClaims) {
      await claimForPayslip(tx, claim, payslipId, run.id, options.actorUserId, label);
    }
  }

  const previous = Array.isArray(run.excluded) ? (run.excluded as ExcludedMember[]) : [];
  const kept = scope ? previous.filter((row) => !scope.includes(row.membershipId)) : [];
  await tx.payrollRun.update({
    where: { id: run.id },
    data: {
      excluded: [...kept, ...excluded],
      ...(scope ? {} : { calculatedAt: now }),
    },
  });
};

const ACTION_VERB: Record<PayslipAction, string> = {
  finalize: "finalized",
  reopen: "reopened",
  skip: "skipped",
  restore: "restored",
  publish: "published",
};

/**
 * Move selected payslips through the workflow. All-or-nothing: if any selected
 * payslip cannot take the action, nothing changes.
 */
export const applyPayslipAction = async (
  tx: Tx,
  run: PayrollRunRow,
  input: {
    action: PayslipAction;
    payslipIds: string[];
    actorUserId: string;
    reason?: string | null;
  },
) => {
  const ids = [...new Set(input.payslipIds)];
  const slips = await tx.payslip.findMany({
    where: { runId: run.id, id: { in: ids } },
    select: { id: true, membershipId: true, status: true },
  });
  if (slips.length !== ids.length) {
    throw new HttpError(404, "Some selected payslips are not part of this payroll.");
  }
  const blocked = slips.filter((slip) => !canApply(input.action, slip.status));
  if (blocked.length > 0) {
    const allowed = PAYSLIP_TRANSITIONS[input.action].from.join(" or ");
    throw new HttpError(
      409,
      `${blocked.length} selected payslip(s) cannot be ${ACTION_VERB[input.action]}. Only ${allowed} payslips can.`,
    );
  }
  const memberIds = slips.map((slip) => slip.membershipId);
  const now = new Date();

  if (input.action === "finalize") {
    await calculateRun(tx, run, { actorUserId: input.actorUserId, membershipIds: memberIds });
    const fresh = await tx.payslip.findMany({
      where: { runId: run.id, id: { in: ids }, status: "draft" },
      select: { id: true, netPay: true },
    });
    if (fresh.length !== ids.length) {
      throw new HttpError(
        409,
        "Some selected people no longer qualify for this payroll. Recalculate and review the list.",
      );
    }
    const negative = fresh.filter((slip) => (decimalToNumber(slip.netPay) ?? 0) < 0);
    if (negative.length > 0) {
      throw new HttpError(
        409,
        `${negative.length} payslip(s) have a negative net pay. Fix their deductions before finalizing.`,
      );
    }
    await tx.payslip.updateMany({
      where: { id: { in: ids } },
      data: { status: "finalized", finalizedAt: now, finalizedByUserId: input.actorUserId },
    });
  } else if (input.action === "reopen" || input.action === "restore") {
    await tx.payslip.updateMany({
      where: { id: { in: ids } },
      data: { status: "draft", finalizedAt: null, finalizedByUserId: null, skipReason: null },
    });
    await calculateRun(tx, run, { actorUserId: input.actorUserId, membershipIds: memberIds });
  } else if (input.action === "skip") {
    await releaseClaims(tx, ids, input.actorUserId);
    await tx.payslip.updateMany({
      where: { id: { in: ids } },
      data: {
        status: "skipped",
        skipReason: input.reason?.trim() || null,
        finalizedAt: null,
        finalizedByUserId: null,
      },
    });
  } else {
    await tx.payslip.updateMany({
      where: { id: { in: ids } },
      data: { status: "published", publishedAt: now, publishedByUserId: input.actorUserId },
    });
    const claims = await tx.reimbursementClaim.findMany({
      where: { payrollRecordId: { in: ids }, status: QUEUED },
      select: { id: true, amountApproved: true },
    });
    for (const claim of claims) {
      await tx.reimbursementClaim.update({
        where: { id: claim.id },
        data: { status: "paid", paidAt: now },
      });
      await appendEvent(tx, {
        claimId: claim.id,
        actorUserId: input.actorUserId,
        action: "mark_paid",
        fromStatus: QUEUED,
        toStatus: "paid",
        amountApproved: decimalToNumber(claim.amountApproved),
        comment: `Paid with ${periodLabel(run.periodYear, run.periodMonth)} payroll.`,
      });
    }
  }
  return {
    ids,
    payslips: slips.map((slip) => ({ id: slip.id, membershipId: slip.membershipId })),
  };
};

/**
 * Lock leave and attendance for the month once every payslip is settled, so a
 * late change cannot silently disagree with what was paid.
 */
export const lockPayrollPeriod = async (tx: Tx, run: PayrollRunRow, actorUserId: string) => {
  const open = await tx.payslip.count({
    where: { runId: run.id, status: { in: ["draft", "finalized"] } },
  });
  if (open > 0) return false;
  const period = payrollPeriod(run.periodYear, run.periodMonth);
  const overlapping = await tx.payrollPeriodLock.findFirst({
    where: {
      organizationId: run.entityId,
      locked: true,
      startDate: { lte: toDate(period.end) },
      endDate: { gte: toDate(period.start) },
    },
    select: { id: true },
  });
  if (overlapping) return true;
  const periodName = `Payroll ${periodLabel(run.periodYear, run.periodMonth)}`;
  const data = {
    startDate: toDate(period.start),
    endDate: toDate(period.end),
    locked: true,
    lockedById: actorUserId,
    lockedAt: new Date(),
    unlockReason: null,
    unlockedById: null,
    unlockedAt: null,
  };
  await tx.payrollPeriodLock.upsert({
    where: { organizationId_periodName: { organizationId: run.entityId, periodName } },
    create: { organizationId: run.entityId, periodName, ...data },
    update: data,
  });
  return true;
};

/** Delete a run that has not paid anyone yet, handing its claims back to the queue. */
export const deleteRun = async (tx: Tx, run: PayrollRunRow, actorUserId: string) => {
  const published = await tx.payslip.count({ where: { runId: run.id, status: "published" } });
  if (published > 0) {
    throw new HttpError(409, "This payroll has published payslips and cannot be deleted.");
  }
  const slips = await tx.payslip.findMany({ where: { runId: run.id }, select: { id: true } });
  await releaseClaims(
    tx,
    slips.map((slip) => slip.id),
    actorUserId,
  );
  await tx.payrollRun.delete({ where: { id: run.id } });
};
