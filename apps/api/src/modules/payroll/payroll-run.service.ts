import { randomUUID } from "node:crypto";
import { endOfDayInTimeZone, todayInTimeZone } from "../../lib/date-only.js";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { isMoveEnd } from "../../lib/employment-history.js";
import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../lib/employee-offboard.js";
import { HttpError } from "../../lib/http.js";
import { isEmployeePf, needsPayrollPf } from "./employee-pf.js";
import { filterPayslipNotes } from "./payslip-notes.js";
import { Prisma } from "../../lib/prisma.js";
import { holidayDatesInRange, workingDaysForOrg } from "../leave/leave.service.js";
import {
  arrearsDue,
  monthlyStructureNet,
  storedUnpaidLeave,
  type ArrearsVersion,
} from "./arrears.js";
import {
  loadProfessionalTaxWithheld,
  professionalTaxId,
  professionalTaxSlabsFor,
} from "./professional-tax.js";
import {
  loadTdsHistory,
  monthsWithoutPayslip,
  NO_TDS_HISTORY,
  TDS_NEWEST_FIRST,
  type TdsHistory,
} from "./employee-tds.service.js";
import { promoteDueCompensations } from "./compensation-lifecycle.js";
import {
  billablesPayslipLabel,
  loadBillablesPayouts,
  saveBillablesPayout,
} from "./billables-payroll.js";
import { appendEvent } from "./reimbursement-claim-helpers.js";
import {
  evaluatePayrollDeduction,
  type CalculationMethod,
  type ComponentType,
} from "./calculation-engine.js";
import { COMPENSATION_TIMELINE_STATUSES, decimalToNumber, toDateOnly } from "./payroll.helpers.js";
import {
  calculatePayslip,
  payslipLineChanges,
  storedLineChanges,
  typedAmounts,
  earliestPayoutStart,
  payrollPeriod,
  type CompensationSlice,
  type PayslipCalcInput,
  type StructureComponentType,
} from "./payslip-calc.js";
import {
  canApply,
  currentStint,
  earlierStints,
  fiscalStartMonth,
  hasPaidDay,
  isFinalSettlement,
  maskAccountNumber,
  periodHasEnded,
  periodKey,
  periodLabel,
  PAYSLIP_TRANSITIONS,
  payrollClosedMessage,
  stintForPeriod,
  unpaidLeaveByDate,
  type PayslipAction,
  blockingNotes,
} from "./payroll-run.rules.js";
import {
  indianTaxYear,
  isTdsLabel,
  salaryTdsId,
  tdsDetailsFor,
  tdsSettingsFor,
  type TdsInput,
} from "./salary-tds.js";
import { formatPayrollNumber } from "./money-display.js";
import { payslipCompany } from "./serialize-payslip.js";
import { instalmentsTakenOutside, recurringLineDue } from "./recurring-adjustments.js";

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

const fullName = (user: { firstName: string | null; lastName: string | null; email: string }) =>
  [user.firstName, user.lastName].filter(Boolean).join(" ").trim() || user.email;

const rosterSelect = {
  id: true,
  employeeNumber: true,
  employmentType: true,
  workLocation: true,
  joinedOn: true,
  rejoinedOn: true,
  lastWorkingDay: true,
  employmentStints: { select: { startedOn: true, endedOn: true } },
  user: { select: { firstName: true, lastName: true, email: true } },
  department: { select: { name: true } },
  designation: { select: { name: true } },
  profile: { select: { taxIdentifier: true } },
} as const;

type RosterMember = Prisma.MembershipGetPayload<{ select: typeof rosterSelect }>;

/**
 * Employees on the roster at any point in the month. Admins who are not employees
 * never get a payslip; leavers do for the days they worked. Someone brought back
 * stays on earlier months' rosters; the calculation skips the days in between.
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

type RecurringFields = {
  kind: string;
  label: string;
  taxable: boolean;
  amount: number;
  instalment: number;
  instalments: number;
};

const employeeSnapshot = (
  member: RosterMember,
  period: { start: string; end: string },
  moves: Parameters<typeof isMoveEnd>[0],
) => {
  const current = currentStint(member);
  const stint = stintForPeriod(
    [
      ...earlierStints(member.employmentStints),
      { from: current.joinedOn, to: current.lastWorkingDay },
    ],
    period,
  );
  return {
    name: fullName(member.user),
    email: member.user.email,
    employeeNumber: member.employeeNumber,
    department: member.department?.name ?? null,
    designation: member.designation?.name ?? null,
    employmentType: member.employmentType,
    workLocation: member.workLocation,
    joinedOn: member.joinedOn ? toDateOnly(member.joinedOn) : null,
    lastWorkingDay: stint?.to ?? null,
    ...(isMoveEnd(moves, member.id, stint?.to ?? null) ? { moved: true } : {}),
  };
};

/** Deductions set to apply in payroll only, so they are on no template. */
export const loadPayrollOnlyComponents = (
  db: Pick<Prisma.TransactionClient, "salaryComponent">,
  entityId: string,
) =>
  db.salaryComponent.findMany({
    where: {
      entityId,
      id: { not: professionalTaxId(entityId) },
      appliesIn: "payroll",
      componentType: "deduction",
      status: "active",
      deletedAt: null,
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });

/** What payroll takes off these salaries on top of their own lines. */
export const payrollDeductionsFor = (
  components: Awaited<ReturnType<typeof loadPayrollOnlyComponents>>,
  slices: CompensationSlice[],
) => {
  const notes: Array<{ code: string; message: string }> = [];
  const deductions = components.flatMap((component) => {
    const byCompensationId: Array<{ compensationId: string; annualAmount: number }> = [];
    for (const slice of slices) {
      // Salaries saved before the component became payroll-only still carry its line.
      const alreadyInSalary = slice.lines.some(
        (line) => line.componentId === component.id && line.annualAmount > 0,
      );
      const notChosen =
        component.appliesToAll === false && !slice.optionalPayrollIds?.includes(component.id);
      if (
        alreadyInSalary ||
        notChosen ||
        (isEmployeePf(component.name) && !needsPayrollPf(slice.lines))
      ) {
        byCompensationId.push({ compensationId: slice.compensationId, annualAmount: 0 });
        continue;
      }
      const evaluated = evaluatePayrollDeduction({
        annualCtc: slice.annualCtc,
        componentName: component.name,
        calculationMethod: component.calculationMethod as CalculationMethod,
        percent: decimalToNumber(component.defaultPercent),
        amount: decimalToNumber(component.defaultAmount),
        formula: component.defaultFormula,
        referenceComponentId: component.referenceComponentId,
        structureLines: slice.lines.map((line) => ({
          componentId: line.componentId,
          componentName: line.name,
          componentType: line.componentType as ComponentType,
          code: line.code,
          annualAmount: line.annualAmount,
        })),
      });
      if (!evaluated.ok) {
        notes.push({
          code: "payroll_deduction_failed",
          message: `${component.name} was not applied: ${evaluated.message}`,
        });
        return [];
      }
      byCompensationId.push({
        compensationId: slice.compensationId,
        annualAmount: evaluated.annualAmount,
      });
    }
    if (byCompensationId.every((part) => part.annualAmount <= 0)) return [];
    return [
      {
        componentId: component.id,
        label: component.name,
        taxable: component.taxable,
        prorate: component.prorate,
        byCompensationId,
      },
    ];
  });
  return { deductions, notes };
};

/**
 * Serialize an organization's payroll work. Arrears in one month depend on payslips in
 * others, so every month is locked. Call it before any read in the transaction: MySQL
 * fixes what a transaction sees at its first plain read, which must come after the wait.
 */
export const lockPayrollRuns = async (tx: Tx, entityId: string) => {
  await tx.$queryRawUnsafe(
    `SELECT id FROM hrms_ce_payroll_runs WHERE entityId = ? FOR UPDATE`,
    entityId,
  );
};

/** Pay is fixed from finalizing on, so a later salary change is owed as arrears. */
const SETTLED_STATUSES = ["finalized", "published"];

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
    select: { id: true, amountApproved: true, billablesPayoutKey: true },
  });
  for (const claim of claims) {
    // Billables eligibility is checked again on the next calculation. A released
    // reservation must not leave an approved payout or keep the claim tied to this entity.
    const nextStatus = claim.billablesPayoutKey ? "withdrawn" : "ready_for_payout";
    await tx.reimbursementClaim.update({
      where: { id: claim.id },
      data: {
        status: nextStatus,
        payrollCycleId: null,
        payrollRecordId: null,
        ...(claim.billablesPayoutKey ? { billablesPayoutKey: null } : {}),
      },
    });
    await appendEvent(tx, {
      claimId: claim.id,
      actorUserId,
      action: "payroll_release",
      fromStatus: QUEUED,
      toStatus: nextStatus,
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
  const claimed = await tx.reimbursementClaim.updateMany({
    where: {
      id: claim.id,
      status: { in: PAYABLE_CLAIM_STATUSES },
      OR: [{ payrollRecordId: null }, { payrollRecordId: payslipId }],
    },
    data: { status: QUEUED, payrollCycleId: runId, payrollRecordId: payslipId },
  });
  if (claimed.count === 0) {
    throw new HttpError(
      409,
      "A reimbursement claim was just added to another payroll. Recalculate to pick up the change.",
    );
  }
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

/**
 * A draft whose person stops qualifying is deleted, unless a reviewer already put
 * work into it (adjustments or extra loss-of-pay days). Then it is skipped with
 * the reason, so the work survives and can be restored if they qualify again.
 */
const retireDraft = async (
  tx: Tx,
  slip: { id: string; manualLopDays: { toString(): string } | null },
  reason: string,
  context: { entityId: string; label: string; actorUserId: string },
) => {
  const edited =
    (decimalToNumber(slip.manualLopDays) ?? 0) > 0 ||
    (await tx.payslipAdjustment.count({ where: { payslipId: slip.id, amount: { gt: 0 } } })) > 0;
  if (!edited) {
    await removeDraft(tx, slip.id, context.actorUserId);
    return;
  }
  await releaseClaims(tx, [slip.id], context.actorUserId);
  await tx.payslip.update({
    where: { id: slip.id },
    data: { status: "skipped", skipReason: `No longer qualifies: ${reason}`.slice(0, 500) },
  });
  const actor = await tx.user.findUnique({
    where: { id: context.actorUserId },
    select: { firstName: true, lastName: true, email: true },
  });
  await writeAuditLog(tx, {
    organizationId: context.entityId,
    actorUserId: context.actorUserId,
    actorName: actor ? actorDisplayName(actor) : null,
    module: "payroll",
    feature: "payroll_run",
    action: "UPDATE",
    entityType: "payslip",
    entityId: slip.id,
    description: `Skipped a draft ${context.label} payslip that no longer qualifies (${reason}). Its adjustments were kept.`,
  });
};

const NOT_ON_ROSTER = "Not employed during this month.";
const EXITED_WITHOUT_LAST_DAY = "Marked exited without a last working day.";

const asStructureType = (value: string): StructureComponentType | null =>
  value === "earning" || value === "deduction" || value === "employer_contribution" ? value : null;

/** Component ids stored as JSON on a payslip; anything unreadable counts as none. */
export const componentIdList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : [];

const compensationSlice = (row: {
  id: string;
  createdAt: Date;
  effectiveFrom: Date;
  effectiveTo: Date | null;
  annualCtc: { toString(): string } | number | null;
  currency: string;
  optionalPayrollIds?: unknown;
  lines: Array<{
    componentId: string;
    componentNameSnapshot: string;
    componentCode?: string | null;
    componentType: string;
    calculationMethod?: string | null;
    referenceComponentId?: string | null;
    percent?: { toString(): string } | number | null;
    annualAmount: { toString(): string } | number | null;
    taxable: boolean;
    payFrequency: string;
    sortOrder: number;
    component: { code: string | null; variablePay: boolean };
  }>;
}): ArrearsVersion => ({
  compensationId: row.id,
  createdAt: row.createdAt,
  effectiveFrom: toDateOnly(row.effectiveFrom),
  effectiveTo: row.effectiveTo ? toDateOnly(row.effectiveTo) : null,
  annualCtc: decimalToNumber(row.annualCtc) ?? 0,
  currency: row.currency,
  optionalPayrollIds: componentIdList(row.optionalPayrollIds),
  lines: row.lines.flatMap((line) => {
    const componentType = asStructureType(line.componentType);
    if (!componentType) return [];
    return [
      {
        componentId: line.componentId,
        name: line.componentNameSnapshot,
        componentType,
        code: line.componentCode ?? line.component?.code ?? null,
        variablePay: line.component?.variablePay ?? false,
        annualAmount: decimalToNumber(line.annualAmount) ?? 0,
        taxable: line.taxable,
        payFrequency: line.payFrequency,
        sortOrder: line.sortOrder,
        calculationMethod: line.calculationMethod ?? null,
        referenceComponentId: line.referenceComponentId ?? null,
        percent: line.percent === undefined ? null : decimalToNumber(line.percent),
      },
    ];
  }),
});

/**
 * TDS (India) replaces any other TDS line in the salary, so arrears for a month it was
 * deducted in must leave those lines out too.
 */
const replacedTdsIds = (slices: ArrearsVersion[]) =>
  slices.flatMap((slice) =>
    slice.lines
      .filter((line) => line.componentType === "deduction" && isTdsLabel(line.name))
      .map((line) => line.componentId),
  );

/** What a settled payslip left out or paid as typed, so arrears do not pay it back. */
const settledLineChanges = (
  row: { excludedComponentIds: unknown; lineChanges: unknown; tds: unknown; entityId: string },
  slices: ArrearsVersion[],
) => {
  const excluded = componentIdList(row.excludedComponentIds);
  const tdsReplaced = row.tds || excluded.includes(salaryTdsId(row.entityId));
  return {
    excludedComponentIds: new Set([...excluded, ...(tdsReplaced ? replacedTdsIds(slices) : [])]),
    lineAmounts: typedAmounts(row.lineChanges),
  };
};

/** What a draft would hold if it were recalculated now. */
export type PreviewRow = {
  payslipId: string;
  values: {
    currency: string;
    paidDays: number;
    unpaidLeaveDays: number;
    reimbursementTotal: number;
    netPay: number;
  };
  items: Array<{ section: string; label: string; amount: number }>;
};

/**
 * Recalculate draft payslips (and create missing ones) for the run. Finalized,
 * published and skipped payslips are never touched. With `membershipIds`, only
 * those people are recalculated. With `preview`, results for existing drafts are
 * added to it and no payroll record is changed.
 */
export const calculateRun = async (
  tx: Tx,
  run: PayrollRunRow,
  options: {
    actorUserId: string;
    membershipIds?: string[] | null;
    checkAdjustmentId?: string;
    preview?: PreviewRow[];
  },
) => {
  const scope = options.membershipIds ?? null;
  const period = payrollPeriod(run.periodYear, run.periodMonth);
  const label = periodLabel(run.periodYear, run.periodMonth);
  const org = await tx.organization.findUniqueOrThrow({
    where: { id: run.entityId },
    select: {
      fiscalYearStartMonth: true,
      timezone: true,
      reimbursementSettings: { select: { source: true } },
      modules: { where: { moduleId: "reimbursements", enabled: true }, select: { moduleId: true } },
    },
  });
  const timeZone = org.timezone?.trim() || "Asia/Kolkata";
  const today = todayInTimeZone(timeZone);
  // A raise that became due since anyone last opened the employee is still marked
  // scheduled; promote it so the versions read below have settled date ranges.
  await promoteDueCompensations(tx, run.entityId, undefined, toDate(today));

  const [roster, existing, exitedWithoutLastDay] = await Promise.all([
    rosterForPeriod(tx, run.entityId, period, scope),
    tx.payslip.findMany({
      where: { runId: run.id, ...(scope ? { membershipId: { in: scope } } : {}) },
      select: {
        id: true,
        membershipId: true,
        status: true,
        manualLopDays: true,
        extraDays: true,
        excludedComponentIds: true,
        lineChanges: true,
      },
    }),
    tx.membership.findMany({
      where: {
        organizationId: run.entityId,
        isEmployed: true,
        employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS,
        lastWorkingDay: null,
        ...(scope ? { id: { in: scope } } : {}),
        OR: [{ joinedOn: null }, { joinedOn: { lte: toDate(period.end) } }],
      },
      select: { id: true, employeeNumber: true, user: { select: rosterSelect.user.select } },
    }),
  ]);
  const exitedWithoutLastDayIds = new Set(exitedWithoutLastDay.map((member) => member.id));
  const existingByMember = new Map(existing.map((row) => [row.membershipId, row]));
  const rosterIds = new Set(roster.map((member) => member.id));

  const retireContext = { entityId: run.entityId, label, actorUserId: options.actorUserId };
  for (const slip of existing) {
    if (!options.preview && slip.status === "draft" && !rosterIds.has(slip.membershipId)) {
      await retireDraft(
        tx,
        slip,
        exitedWithoutLastDayIds.has(slip.membershipId) ? EXITED_WITHOUT_LAST_DAY : NOT_ON_ROSTER,
        retireContext,
      );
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

  const thisMonth = periodKey(run.periodYear, run.periodMonth);
  const groupBy = <T extends { membershipId: string }>(rows: T[]) => {
    const map = new Map<string, T[]>();
    for (const row of rows) {
      const list = map.get(row.membershipId) ?? [];
      list.push(row);
      map.set(row.membershipId, list);
    }
    return map;
  };
  // Arrears look back over the same window the yearly payout does, so the salary
  // versions and leave loaded here cover every month that can be corrected.
  const bucketStart = earliestPayoutStart(run.periodYear, run.periodMonth);
  const [
    compensations,
    leaves,
    holidays,
    workingDays,
    adjustments,
    claims,
    settledEarlier,
    arrearsElsewhere,
    payrollOnlyComponents,
    paidOnceItems,
    recurringPlans,
    recurringPaid,
  ] = await Promise.all([
    tx.employeeCompensation.findMany({
      where: {
        entityId: run.entityId,
        membershipId: { in: targetIds },
        status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
        effectiveFrom: { lte: toDate(period.end) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(bucketStart) } }],
      },
      include: {
        template: { select: { documentTitle: true } },
        lines: {
          orderBy: { sortOrder: "asc" },
          include: { component: { select: { code: true, variablePay: true } } },
        },
      },
      orderBy: { effectiveFrom: "asc" },
    }),
    tx.leaveRequest.findMany({
      where: {
        organizationId: run.entityId,
        membershipId: { in: targetIds },
        status: "approved",
        leaveType: { paid: false },
        startDate: { lte: toDate(period.end) },
        endDate: { gte: toDate(bucketStart) },
      },
      select: {
        membershipId: true,
        startDate: true,
        endDate: true,
        startHalfDay: true,
        endHalfDay: true,
      },
    }),
    holidayDatesInRange(tx, run.entityId, bucketStart, period.end),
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
        billablesPayoutKey: null,
        OR: [
          { readyForPayoutAt: null },
          { readyForPayoutAt: { lte: endOfDayInTimeZone(period.end, timeZone) } },
        ],
        AND: [{ OR: [{ payrollRecordId: null }, { payrollRecordId: { in: draftIds } }] }],
      },
      include: { category: { select: { name: true, taxable: true } } },
      orderBy: { expenseDate: "asc" },
    }),
    tx.payslip.findMany({
      where: {
        entityId: run.entityId,
        membershipId: { in: targetIds },
        status: { in: SETTLED_STATUSES },
        run: { periodStart: { gte: toDate(bucketStart) }, periodEnd: { lt: toDate(period.start) } },
      },
      select: {
        membershipId: true,
        currency: true,
        publishedAt: true,
        finalizedAt: true,
        manualLopDays: true,
        unpaidLeaveDates: true,
        entityId: true,
        excludedComponentIds: true,
        lineChanges: true,
        tds: true,
        run: { select: { periodYear: true, periodMonth: true } },
        items: {
          where: { source: "structure", payFrequency: "monthly" },
          select: { componentId: true, section: true, label: true, amount: true },
        },
      },
    }),
    tx.payslipAdjustment.findMany({
      where: {
        arrearsFor: { not: null },
        payslip: {
          entityId: run.entityId,
          membershipId: { in: targetIds },
          status: { not: "skipped" },
          runId: { not: run.id },
        },
      },
      select: {
        arrearsFor: true,
        kind: true,
        amount: true,
        payslip: { select: { membershipId: true } },
      },
    }),
    loadPayrollOnlyComponents(tx, run.entityId),
    tx.payslipItem.findMany({
      where: {
        source: "structure",
        section: "earning",
        payFrequency: "once",
        payslip: {
          entityId: run.entityId,
          membershipId: { in: targetIds },
          status: { in: ["finalized", "published"] },
        },
      },
      select: { componentId: true, payslip: { select: { membershipId: true } } },
    }),
    tx.payrollRecurringAdjustment.findMany({
      where: {
        entityId: run.entityId,
        membershipId: { in: targetIds },
        stoppedAt: null,
        startsFrom: { lte: thisMonth },
      },
      orderBy: { createdAt: "asc" },
    }),
    tx.payslipAdjustment.findMany({
      where: {
        recurringId: { not: null },
        amount: { gt: 0 },
        payslip: {
          entityId: run.entityId,
          membershipId: { in: targetIds },
          ...instalmentsTakenOutside(run),
        },
      },
      select: { recurringId: true, instalments: true },
    }),
  ]);
  const moves = await tx.employeeMove.findMany({
    where: { fromOrganizationId: run.entityId, fromMembershipId: { in: targetIds } },
    select: { fromMembershipId: true, effectiveOn: true },
  });
  const tdsId = salaryTdsId(run.entityId);
  const taxYear = indianTaxYear(run.periodYear, run.periodMonth);
  const tdsComponent = await tx.salaryComponent.findFirst({
    where: { id: tdsId, entityId: run.entityId, status: "active", deletedAt: null },
    select: { tdsSettings: true },
  });
  const ptId = professionalTaxId(run.entityId);
  const ptComponent = await tx.salaryComponent.findFirst({
    where: { id: ptId, entityId: run.entityId, status: "active", deletedAt: null },
    select: { tdsSettings: true },
  });
  const professionalTax = ptComponent
    ? { id: ptId, slabs: professionalTaxSlabsFor(ptComponent.tdsSettings) }
    : null;
  const professionalTaxWithheld = professionalTax
    ? await loadProfessionalTaxWithheld(tx, {
        entityId: run.entityId,
        membershipIds: targetIds,
        taxYear,
        before: toDate(period.start),
      })
    : null;
  const tdsDetails = groupBy(
    tdsComponent
      ? await tx.employeeTds.findMany({
          where: {
            entityId: run.entityId,
            membershipId: { in: targetIds },
            taxYear,
          },
          orderBy: TDS_NEWEST_FIRST,
          select: { membershipId: true, taxYear: true, details: true },
        })
      : [],
  );
  const tdsHistory = tdsComponent
    ? await loadTdsHistory(tx, {
        entityId: run.entityId,
        membershipIds: targetIds,
        taxYear,
        before: toDate(period.start),
      })
    : new Map<string, TdsHistory>();
  const plansByMember = groupBy(recurringPlans);
  const instalmentsUsed = new Map<string, number>();
  for (const row of recurringPaid) {
    instalmentsUsed.set(
      row.recurringId!,
      (instalmentsUsed.get(row.recurringId!) ?? 0) + (row.instalments ?? 1),
    );
  }

  const compensationsByMember = groupBy(compensations);
  const leavesByMember = groupBy(leaves);
  const billablesPayouts =
    org.reimbursementSettings?.source === "billables" && org.modules.length
      ? await loadBillablesPayouts(tx, run.entityId, targets, draftIds, period.end)
      : null;
  const claimsByMember = groupBy(claims);
  const billablesByMember = groupBy(billablesPayouts?.payouts ?? []);
  const settledByMember = groupBy(settledEarlier);
  const paidOnceByMember = new Map<string, Set<string>>();
  for (const item of paidOnceItems) {
    if (!item.componentId) continue;
    const paid = paidOnceByMember.get(item.payslip.membershipId) ?? new Set<string>();
    paid.add(item.componentId);
    paidOnceByMember.set(item.payslip.membershipId, paid);
  }
  const adjustmentsBySlip = new Map<string, typeof adjustments>();
  for (const row of adjustments) {
    const list = adjustmentsBySlip.get(row.payslipId) ?? [];
    list.push(row);
    adjustmentsBySlip.set(row.payslipId, list);
  }
  const arrearsPaid = new Map<string, Map<string, number>>();
  for (const row of arrearsElsewhere) {
    const byMonth = arrearsPaid.get(row.payslip.membershipId) ?? new Map<string, number>();
    const signed = (decimalToNumber(row.amount) ?? 0) * (row.kind === "deduction" ? -1 : 1);
    byMonth.set(row.arrearsFor!, (byMonth.get(row.arrearsFor!) ?? 0) + signed);
    arrearsPaid.set(row.payslip.membershipId, byMonth);
  }

  // Someone marked exited without a last working day cannot be paid correctly, so
  // they are listed for the reviewer to fix in Exit Management.
  const excluded: ExcludedMember[] = exitedWithoutLastDay.map((member) => ({
    membershipId: member.id,
    name: fullName(member.user),
    employeeNumber: member.employeeNumber,
    reason: EXITED_WITHOUT_LAST_DAY,
  }));
  const now = new Date();
  for (const member of targets) {
    const slip = existingByMember.get(member.id) ?? null;
    const memberCompensations = compensationsByMember.get(member.id) ?? [];
    const slices = memberCompensations.map(compensationSlice);
    const slipAdjustments = slip ? (adjustmentsBySlip.get(slip.id) ?? []) : [];
    const fiscalYearStartMonth = fiscalStartMonth(org.fiscalYearStartMonth);
    const { joinedOn, lastWorkingDay } = currentStint(member);
    const stintsBefore = earlierStints(member.employmentStints);
    const unpaidLeave = unpaidLeaveByDate(
      (leavesByMember.get(member.id) ?? []).map((row) => ({
        startDate: toDateOnly(row.startDate),
        endDate: toDateOnly(row.endDate),
        startHalfDay: row.startHalfDay,
        endHalfDay: row.endHalfDay,
      })),
      { holidays, workingDays },
    );
    // Each corrected month gets one arrears line per draft. It follows the salary until
    // someone edits it; a removed one stays behind at zero so it is not re-added.
    const arrearsOnDraft = slipAdjustments.filter((row) => row.arrearsFor);
    const owedArrears = arrearsDue({
      fiscalYearStartMonth,
      joinedOn,
      lastWorkingDay,
      earlierStints: stintsBefore,
      versions: slices,
      unpaidLeave,
      settled: (settledByMember.get(member.id) ?? []).map((row) => ({
        year: row.run.periodYear,
        month: row.run.periodMonth,
        currency: row.currency,
        settledAt: row.finalizedAt ?? row.publishedAt,
        manualLopDays: decimalToNumber(row.manualLopDays) ?? 0,
        unpaidLeave: storedUnpaidLeave(row.unpaidLeaveDates),
        paidMonthlyNet: monthlyStructureNet(row.items, typedAmounts(row.lineChanges)),
        ...settledLineChanges(row, slices),
      })),
      alreadyPaid: arrearsPaid.get(member.id) ?? new Map(),
    });
    const newArrears = owedArrears
      .filter((line) => !arrearsOnDraft.some((row) => row.arrearsFor === line.key))
      .map((line) => ({
        id: randomUUID(),
        kind: line.amount > 0 ? ("earning" as const) : ("deduction" as const),
        label: `Arrears for ${line.label}`,
        amount: Math.abs(line.amount),
        autoAmount: line.amount,
        taxable: true,
        note: "Salary was revised after this month was finalized.",
        arrearsFor: line.key,
        currency: line.currency,
      }));
    const arrearsSet = new Map<string, { kind: string; amount: number; autoAmount: number }>();
    const arrearsToDrop: string[] = [];
    const arrearsNotes: Array<{ code: string; message: string }> = [];
    for (const row of arrearsOnDraft) {
      const amount = decimalToNumber(row.amount) ?? 0;
      if (amount <= 0) continue;
      const shown = row.kind === "deduction" ? -amount : amount;
      const due = owedArrears.find((line) => line.key === row.arrearsFor);
      const owed = due?.amount ?? 0;
      if (shown === owed && row.kind !== "reimbursement") continue;
      const auto = decimalToNumber(row.autoAmount);
      if (shown !== auto || row.kind === "reimbursement") {
        // Edited, or added before autoAmount was kept: never overwrite it.
        if (auto !== owed) {
          const [year, month] = row.arrearsFor!.split("-").map(Number);
          const currency = due?.currency ?? slices.at(-1)?.currency;
          arrearsNotes.push({
            code: "arrears_outdated",
            message: `Check the arrears for ${periodLabel(year!, month!)}: the salary now gives ${formatPayrollNumber(owed, currency)}, not ${formatPayrollNumber(shown, currency)}.`,
          });
        }
      } else if (owed === 0) {
        arrearsToDrop.push(row.id);
      } else {
        arrearsSet.set(row.id, {
          kind: owed > 0 ? "earning" : "deduction",
          amount: Math.abs(owed),
          autoAmount: owed,
        });
      }
    }
    // Repeating lines are refreshed from their plan each time; a line Finance
    // removed for this month stays at zero, so the plan runs a month longer.
    const recurringOnDraft = new Map(
      slipAdjustments.filter((row) => row.recurringId).map((row) => [row.recurringId!, row]),
    );
    const finalSettlement =
      isFinalSettlement(lastWorkingDay, period) && !isMoveEnd(moves, member.id, lastWorkingDay);
    const recurringSet = new Map<string, RecurringFields>();
    const recurringToAdd: Array<RecurringFields & { id: string; recurringId: string }> = [];
    const recurringToDrop: string[] = [];
    const plans = plansByMember.get(member.id) ?? [];
    for (const plan of plans) {
      const row = recurringOnDraft.get(plan.id);
      if (row && (decimalToNumber(row.amount) ?? 0) <= 0) continue;
      const due = recurringLineDue(
        {
          kind: plan.kind === "deduction" ? "deduction" : "earning",
          amount: decimalToNumber(plan.amount) ?? 0,
          totalMonths: plan.totalMonths,
          startsFrom: plan.startsFrom,
          stopped: false,
        },
        { period: thisMonth, used: instalmentsUsed.get(plan.id) ?? 0, finalSettlement },
      );
      if (!due) {
        if (row) recurringToDrop.push(row.id);
        continue;
      }
      const fields = {
        kind: plan.kind,
        label: plan.label,
        taxable: plan.taxable,
        amount: due.amount,
        instalment: due.instalment,
        instalments: due.instalments,
      };
      if (row) recurringSet.set(row.id, fields);
      else recurringToAdd.push({ id: randomUUID(), recurringId: plan.id, ...fields });
    }
    for (const [recurringId, row] of recurringOnDraft) {
      if (
        (decimalToNumber(row.amount) ?? 0) > 0 &&
        !plans.some((plan) => plan.id === recurringId)
      ) {
        recurringToDrop.push(row.id);
      }
    }
    const linesToDrop = [...recurringToDrop, ...arrearsToDrop];
    const draftLines = [
      ...slipAdjustments
        .filter((row) => !linesToDrop.includes(row.id))
        .map((row) => ({ ...row, ...recurringSet.get(row.id), ...arrearsSet.get(row.id) })),
      ...recurringToAdd,
    ];
    const monthSlices = slices.filter(
      (slice) =>
        slice.effectiveFrom <= period.end &&
        (slice.effectiveTo === null || slice.effectiveTo >= period.start),
    );
    const { deductions: payrollDeductions, notes: payrollNotes } = payrollDeductionsFor(
      payrollOnlyComponents,
      monthSlices,
    );

    let tds: TdsInput | null = null;
    if (tdsComponent) {
      const { paidIncome, withheld, settled, waitingFor } =
        tdsHistory.get(member.id) ?? NO_TDS_HISTORY;
      const details = tdsDetailsFor(tdsDetails.get(member.id) ?? [], taxYear);
      const missing = details?.ownPay
        ? []
        : monthsWithoutPayslip({ taxYear, before: thisMonth, joinedOn, settled });
      tds = {
        id: tdsId,
        year: taxYear,
        ...tdsSettingsFor(tdsComponent.tdsSettings, taxYear),
        details,
        paidIncome,
        withheld,
        notes: [
          ...(missing.length
            ? [
                {
                  code: "tds_missing_pay",
                  message: `TDS does not include ${missing.join(", ")}: no finalized payslip. If we paid salary then, add it in this person's TDS details.`,
                },
              ]
            : []),
          ...(waitingFor.length
            ? [
                {
                  code: "tds_previous_entity_pending",
                  message: `TDS does not include ${waitingFor.join(", ")} yet: that payslip is not finalized there.`,
                },
              ]
            : []),
          ...(member.profile?.taxIdentifier?.trim()
            ? []
            : [{ code: "tds_no_pan", message: "No PAN is saved for this person." }]),
        ],
      };
    }

    const payslipInput: Omit<PayslipCalcInput, "reimbursements"> = {
      year: run.periodYear,
      month: run.periodMonth,
      fiscalYearStartMonth,
      joinedOn,
      lastWorkingDay,
      earlierStints: stintsBefore,
      slices,
      unpaidLeave,
      manualLopDays: slip ? (decimalToNumber(slip.manualLopDays) ?? 0) : 0,
      extraDays: slip ? (decimalToNumber(slip.extraDays) ?? 0) : 0,
      excludedComponentIds: new Set(componentIdList(slip?.excludedComponentIds)),
      lineAmounts: typedAmounts(slip?.lineChanges),
      tds,
      professionalTax: professionalTax && {
        ...professionalTax,
        withheld: professionalTaxWithheld?.withheld.get(member.id) ?? 0,
        earlierStateUnknown: professionalTaxWithheld?.stateUnknown.has(member.id) ?? false,
      },
      payrollDeductions,
      paidOnceComponentIds: paidOnceByMember.get(member.id),
      adjustments: draftLines
        .filter((row) => (decimalToNumber(row.amount) ?? 0) > 0)
        .map((row) => ({
          id: row.id,
          kind:
            row.kind === "deduction"
              ? ("deduction" as const)
              : row.kind === "reimbursement"
                ? ("reimbursement" as const)
                : ("earning" as const),
          label: row.label,
          amount: decimalToNumber(row.amount) ?? 0,
          taxable: row.taxable,
        })),
    };
    // Claims and arrears are paid in the salary's currency, which is only known
    // once the salary version for the month is picked; others wait for a payslip
    // in their own currency.
    const salaryOnly = calculatePayslip({ ...payslipInput, reimbursements: [] });
    const billablesClaims = salaryOnly.ok
      ? (billablesByMember.get(member.id) ?? []).filter(
          (claim) => claim.currency === salaryOnly.currency,
        )
      : [];
    const memberClaims = salaryOnly.ok
      ? [
          ...(claimsByMember.get(member.id) ?? []).filter(
            (claim) => claim.currency === salaryOnly.currency,
          ),
          ...billablesClaims,
        ]
      : [];
    // Billables claims left out of this payslip stay free for the next payroll.
    const paidHere = (claim: { billablesPayoutKey: string | null }) =>
      !claim.billablesPayoutKey ||
      !payslipInput.excludedComponentIds?.has(claim.billablesPayoutKey);
    const arrearsToAdd = salaryOnly.ok
      ? newArrears.filter((line) => line.currency === salaryOnly.currency)
      : [];
    const fullInput: PayslipCalcInput = {
      ...payslipInput,
      adjustments: [...payslipInput.adjustments, ...arrearsToAdd],
      reimbursements: memberClaims.map((claim) => ({
        claimId: claim.id,
        lineId: claim.billablesPayoutKey,
        label: claim.billablesPayoutKey
          ? billablesPayslipLabel(claim.title)
          : `${claim.category.name} (${toDateOnly(claim.expenseDate)})`,
        amount: decimalToNumber(claim.amountApproved) ?? 0,
        taxable: claim.category.taxable,
      })),
    };
    const result =
      memberClaims.length === 0 && arrearsToAdd.length === 0
        ? salaryOnly
        : calculatePayslip(fullInput);

    if (!result.ok) {
      // Not employed only happens between stints, which is not something to fix.
      if (result.code !== "not_employed") {
        excluded.push({
          membershipId: member.id,
          name: fullName(member.user),
          employeeNumber: member.employeeNumber,
          reason: result.message,
        });
      }
      if (slip && !options.preview) await retireDraft(tx, slip, result.message, retireContext);
      continue;
    }

    if (
      options.checkAdjustmentId &&
      result.excludedEmployeePfAdjustmentIds.includes(options.checkAdjustmentId)
    ) {
      throw new HttpError(409, "Payroll already deducts employee PF for this payslip.");
    }

    const latestCompensation = memberCompensations.find(
      (compensation) => compensation.id === result.latestCompensationId,
    );
    const values = {
      currency: result.currency,
      documentTitle: latestCompensation?.template.documentTitle ?? null,
      daysInPeriod: result.daysInPeriod,
      employedDays: result.employedDays,
      unpaidLeaveDays: result.unpaidLeaveDays,
      unpaidLeaveDates: result.unpaidLeaveByDay,
      manualLopDays: result.manualLopDays,
      extraDays: result.extraDays,
      unassignedDays: result.unassignedDays,
      paidDays: result.paidDays,
      monthlyCtc: result.monthlyCtc,
      grossEarnings: result.grossEarnings,
      totalDeductions: result.totalDeductions,
      reimbursementTotal: result.reimbursementTotal,
      employerContributions: result.employerContributions,
      lopAmount: result.lopAmount,
      netPay: result.netPay,
      tds: result.tds ?? Prisma.DbNull,
      employee: employeeSnapshot(member, period, moves),
      notes: [
        ...result.notes,
        ...filterPayslipNotes(payrollNotes, result.items),
        ...arrearsNotes,
        ...(billablesPayouts?.ambiguousMemberIds.has(member.id)
          ? [
              {
                code: "billables_ambiguous_employee",
                message:
                  "Billables reimbursements were left out because this employee has active memberships in multiple entities that use Billables.",
              },
            ]
          : []),
        ...((billablesByMember.get(member.id)?.length ?? 0) > billablesClaims.length
          ? [
              {
                code: "billables_currency_mismatch",
                message:
                  "Billables reimbursements in another currency were left out of this payslip.",
              },
            ]
          : []),
      ],
      calculatedAt: now,
    };
    if (options.preview) {
      if (slip) options.preview.push({ payslipId: slip.id, values, items: result.items });
      continue;
    }
    for (const claim of billablesClaims.filter(paidHere)) {
      await saveBillablesPayout(tx, run.entityId, claim);
    }
    const payslipId = slip
      ? (
          await tx.payslip.update({
            where: { id: slip.id },
            data: {
              ...values,
              lineChanges: payslipLineChanges(fullInput, storedLineChanges(slip.lineChanges)),
            },
          })
        ).id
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

    if (arrearsToAdd.length > 0) {
      await tx.payslipAdjustment.createMany({
        data: arrearsToAdd.map((line) => ({
          id: line.id,
          payslipId,
          kind: line.kind,
          label: line.label,
          amount: line.amount,
          taxable: line.taxable,
          note: line.note,
          arrearsFor: line.arrearsFor,
          autoAmount: line.autoAmount,
          createdByUserId: options.actorUserId,
        })),
      });
    }
    for (const [id, data] of [...recurringSet, ...arrearsSet]) {
      await tx.payslipAdjustment.update({ where: { id }, data });
    }
    if (linesToDrop.length > 0) {
      await tx.payslipAdjustment.deleteMany({ where: { id: { in: linesToDrop } } });
    }
    if (recurringToAdd.length > 0) {
      await tx.payslipAdjustment.createMany({
        data: recurringToAdd.map((line) => ({
          ...line,
          payslipId,
          createdByUserId: options.actorUserId,
        })),
      });
    }
    await tx.payslipItem.deleteMany({ where: { payslipId } });
    await tx.payslipItem.createMany({
      data: result.items.map((item) => ({ ...item, payslipId })),
    });

    await releaseClaims(
      tx,
      [payslipId],
      options.actorUserId,
      memberClaims.filter(paidHere).map((claim) => claim.id),
    );
    for (const claim of memberClaims.filter(paidHere)) {
      await claimForPayslip(tx, claim, payslipId, run.id, options.actorUserId, label);
    }
  }

  if (options.preview) return;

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

/** Store tax and bank ids (account number masked) and the employer header on finalize. */
const freezePayslips = async (tx: Tx, entityId: string, ids: string[]) => {
  const [rows, entity] = await Promise.all([
    tx.payslip.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        employee: true,
        membership: {
          select: {
            profile: {
              select: {
                taxIdentifier: true,
                uan: true,
                pfNumber: true,
                esicNumber: true,
                bankName: true,
                bankAccountNumber: true,
                bankCode: true,
              },
            },
          },
        },
      },
    }),
    tx.organization.findUniqueOrThrow({
      where: { id: entityId },
      select: {
        name: true,
        logoUrl: true,
        legalName: true,
        addressLine1: true,
        addressLine2: true,
        city: true,
        postalCode: true,
        country: true,
        taxId: true,
      },
    }),
  ]);
  const company = payslipCompany(entity);
  for (const row of rows) {
    const profile = row.membership.profile;
    const identity = {
      taxIdentifier: profile?.taxIdentifier ?? null,
      uan: profile?.uan ?? null,
      pfNumber: profile?.pfNumber ?? null,
      esicNumber: profile?.esicNumber ?? null,
      bankName: profile?.bankName ?? null,
      bankAccountNumber: maskAccountNumber(profile?.bankAccountNumber),
      bankCode: profile?.bankCode ?? null,
    };
    const employee = (
      row.employee && typeof row.employee === "object" ? row.employee : {}
    ) as Prisma.JsonObject;
    await tx.payslip.update({
      where: { id: row.id },
      data: { employee: { ...employee, frozen: { identity, company } } },
    });
  }
};

const ACTION_VERB: Record<PayslipAction, string> = {
  finalize: "finalized",
  reopen: "reopened",
  skip: "skipped",
  restore: "restored",
  publish: "published",
};

/** Paying a month again uses the new salary, so its arrears elsewhere would pay it twice. */
const assertArrearsNotPaidElsewhere = async (
  tx: Tx,
  run: { id: string; entityId: string; periodYear: number; periodMonth: number },
  membershipIds: string[],
) => {
  const arrears = await tx.payslipAdjustment.findFirst({
    where: {
      arrearsFor: periodKey(run.periodYear, run.periodMonth),
      amount: { gt: 0 },
      payslip: {
        entityId: run.entityId,
        membershipId: { in: membershipIds },
        status: { not: "skipped" },
        runId: { not: run.id },
      },
    },
    select: {
      payslip: { select: { run: { select: { periodYear: true, periodMonth: true } } } },
    },
  });
  if (!arrears) return;
  const later = arrears.payslip.run;
  throw new HttpError(
    409,
    `Arrears for ${periodLabel(run.periodYear, run.periodMonth)} are already on the ${periodLabel(later.periodYear, later.periodMonth)} payslip. Remove them there first, so they are not paid twice.`,
  );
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

  if (input.action === "reopen" || input.action === "skip") {
    await assertArrearsNotPaidElsewhere(tx, run, memberIds);
  }

  if (input.action === "finalize") {
    await calculateRun(tx, run, { actorUserId: input.actorUserId, membershipIds: memberIds });
    const fresh = await tx.payslip.findMany({
      where: { runId: run.id, id: { in: ids }, status: "draft" },
      select: { id: true, netPay: true, notes: true },
    });
    if (fresh.length !== ids.length) {
      throw new HttpError(
        409,
        "Some selected people no longer qualify for this payroll. Recalculate and review the list.",
      );
    }
    const blocked = fresh.filter(
      (slip) =>
        (decimalToNumber(slip.netPay) ?? 0) < 0 ||
        blockingNotes(Array.isArray(slip.notes) ? (slip.notes as Array<{ code: string }>) : [])
          .length > 0,
    );
    if (blocked.length > 0) {
      throw new HttpError(
        409,
        `${blocked.length} payslip(s) need attention: a payroll deduction could not be calculated, Professional Tax needs a state or a reviewed amount, arrears need to be corrected or removed, or net pay is negative.`,
      );
    }
    await tx.payslip.updateMany({
      where: { id: { in: ids } },
      data: { status: "finalized", finalizedAt: now, finalizedByUserId: input.actorUserId },
    });
    await freezePayslips(tx, run.entityId, ids);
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
    const deductions = await tx.payslipItem.findMany({
      where: { payslipId: { in: ids }, section: "deduction", amount: { gt: 0 } },
      select: { payslipId: true, source: true, label: true },
    });
    const automaticPf = new Set<string>();
    const adjustedPf = new Set<string>();
    for (const row of deductions) {
      if (!isEmployeePf(row.label)) continue;
      if (row.source === "structure" || row.source === "payroll") automaticPf.add(row.payslipId);
      if (row.source === "adjustment") adjustedPf.add(row.payslipId);
    }
    if ([...adjustedPf].some((id) => automaticPf.has(id))) {
      throw new HttpError(
        409,
        "Reopen and recalculate payslips with duplicate employee PF before publishing.",
      );
    }
    const claims = await tx.reimbursementClaim.findMany({
      where: { entityId: run.entityId, payrollRecordId: { in: ids }, status: QUEUED },
      select: { id: true, amountApproved: true, billablesPayoutKey: true, currency: true },
    });
    const billablesClaims = claims.filter((claim) => claim.billablesPayoutKey);
    if (billablesClaims.length) {
      const settings = await tx.reimbursementSettings.findUnique({
        where: { entityId: run.entityId },
        select: { source: true },
      });
      if (settings?.source !== "billables") {
        throw new HttpError(
          409,
          "The reimbursement source changed. Reopen and recalculate the payslips before publishing.",
        );
      }
      const targets = await tx.membership.findMany({
        where: { organizationId: run.entityId, id: { in: memberIds }, isEmployed: true },
        select: { id: true, user: { select: { email: true } } },
      });
      const current = new Map(
        (
          await loadBillablesPayouts(
            tx,
            run.entityId,
            targets,
            ids,
            payrollPeriod(run.periodYear, run.periodMonth).end,
          )
        ).payouts.map((claim) => [claim.id, claim]),
      );
      const changed = billablesClaims.some((claim) => {
        const latest = current.get(claim.id);
        return (
          !latest ||
          latest.currency !== claim.currency ||
          latest.amountApproved !== decimalToNumber(claim.amountApproved)
        );
      });
      if (changed) {
        throw new HttpError(
          409,
          "Billables reimbursements changed. Reopen, recalculate, and finalize the payslips before publishing.",
        );
      }
    }
    // The payslip can pay a Billables claim a changed amount; the claim keeps what was paid.
    const billablesItems = billablesClaims.length
      ? await tx.payslipItem.findMany({
          where: { payslipId: { in: ids }, sourceId: { in: billablesClaims.map(({ id }) => id) } },
          select: { sourceId: true, amount: true },
        })
      : [];
    const paidAmounts = new Map(billablesItems.map((item) => [item.sourceId, item.amount]));
    await tx.payslip.updateMany({
      where: { id: { in: ids } },
      data: { status: "published", publishedAt: now, publishedByUserId: input.actorUserId },
    });
    for (const claim of claims) {
      const amountApproved = paidAmounts.get(claim.id) ?? claim.amountApproved;
      await tx.reimbursementClaim.update({
        where: { id: claim.id },
        data: { status: "paid", paidAt: now, amountApproved },
      });
      await appendEvent(tx, {
        claimId: claim.id,
        actorUserId: input.actorUserId,
        action: "mark_paid",
        fromStatus: QUEUED,
        toStatus: "paid",
        amountApproved: decimalToNumber(amountApproved),
        comment: `Paid with ${periodLabel(run.periodYear, run.periodMonth)} payroll.`,
      });
    }
  }
  return {
    ids,
    payslips: slips.map((slip) => ({ id: slip.id, membershipId: slip.membershipId })),
  };
};

export const periodLockActive = async (
  db: Tx,
  entityId: string,
  period: { start: string; end: string },
) =>
  Boolean(
    await db.payrollPeriodLock.findFirst({
      where: {
        organizationId: entityId,
        locked: true,
        startDate: { lte: toDate(period.end) },
        endDate: { gte: toDate(period.start) },
      },
      select: { id: true },
    }),
  );

export const activePeriodLocks = (db: Tx, entityId: string) =>
  db.payrollPeriodLock.findMany({
    where: { organizationId: entityId, locked: true },
    select: { id: true, periodName: true, startDate: true, endDate: true },
    orderBy: { startDate: "asc" },
  });

/**
 * A run closed by publishing with the period lock stays read-only until someone
 * unlocks the period, so paid months cannot change behind locked leave and attendance.
 */
export const assertRunOpen = async (
  tx: Tx,
  run: { entityId: string; periodYear: number; periodMonth: number; closedAt: Date | null },
) => {
  if (!run.closedAt) return;
  if (!(await periodLockActive(tx, run.entityId, payrollPeriod(run.periodYear, run.periodMonth)))) {
    return;
  }
  throw new HttpError(409, payrollClosedMessage(run.periodYear, run.periodMonth));
};

/**
 * Lock leave and attendance for the month once every payslip is settled, so a
 * late change cannot silently disagree with what was paid. A month that is still
 * running is never locked, or check-ins and leave for the remaining days would fail.
 */
export const lockPayrollPeriod = async (
  tx: Tx,
  run: PayrollRunRow,
  actorUserId: string,
  today: string,
) => {
  if (!periodHasEnded(run.periodYear, run.periodMonth, today)) return false;
  const open = await tx.payslip.count({
    where: { runId: run.id, status: { in: ["draft", "finalized"] } },
  });
  if (open > 0) return false;
  await tx.payrollRun.update({ where: { id: run.id }, data: { closedAt: new Date() } });
  const period = payrollPeriod(run.periodYear, run.periodMonth);
  if (await periodLockActive(tx, run.entityId, period)) return true;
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

export type MissingPayslip = {
  runId: string;
  membershipId: string;
  name: string;
  year: number;
  month: number;
  /** Adding the person has to reopen this payroll. */
  closed: boolean;
};

/**
 * People employed on a salary for at least one day of a payroll month who have no payslip
 * in it, oldest month first. A skipped payslip counts as one: Finance skipped it on purpose.
 */
export const findMissingPayslips = async (
  tx: Tx,
  entityId: string,
  filter: { membershipId?: string; runId?: string },
): Promise<MissingPayslip[]> => {
  const { membershipId, runId } = filter;
  const runs = await tx.payrollRun.findMany({
    where: { entityId, id: runId },
    select: { id: true, entityId: true, periodYear: true, periodMonth: true, closedAt: true },
    orderBy: [{ periodYear: "asc" }, { periodMonth: "asc" }],
  });
  if (runs.length === 0) return [];
  const periods = runs.map((run) => payrollPeriod(run.periodYear, run.periodMonth));
  const span = { start: periods[0]!.start, end: periods.at(-1)!.end };

  const [payslips, salaries] = await Promise.all([
    tx.payslip.findMany({
      where: { entityId, membershipId, runId },
      select: { runId: true, membershipId: true },
    }),
    tx.employeeCompensation.findMany({
      where: {
        entityId,
        membershipId,
        status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
        effectiveFrom: { lte: toDate(span.end) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(span.start) } }],
      },
      select: { membershipId: true, effectiveFrom: true, effectiveTo: true },
    }),
  ]);
  const onRun = new Set(payslips.map((slip) => `${slip.runId}:${slip.membershipId}`));
  const salariesByMember = new Map<string, Array<{ from: string; to: string | null }>>();
  for (const row of salaries) {
    if (runs.every((run) => onRun.has(`${run.id}:${row.membershipId}`))) continue;
    const list = salariesByMember.get(row.membershipId) ?? [];
    list.push({
      from: toDateOnly(row.effectiveFrom),
      to: row.effectiveTo ? toDateOnly(row.effectiveTo) : null,
    });
    salariesByMember.set(row.membershipId, list);
  }
  if (salariesByMember.size === 0) return [];
  const members = await rosterForPeriod(tx, entityId, span, [...salariesByMember.keys()]);

  const missing: MissingPayslip[] = [];
  for (const [index, run] of runs.entries()) {
    const people = members.filter((member) => {
      const current = currentStint(member);
      return (
        !onRun.has(`${run.id}:${member.id}`) &&
        hasPaidDay(
          [
            ...earlierStints(member.employmentStints),
            { from: current.joinedOn, to: current.lastWorkingDay },
          ],
          salariesByMember.get(member.id)!,
          periods[index]!,
        )
      );
    });
    if (people.length === 0) continue;
    const closed = Boolean(run.closedAt) && (await periodLockActive(tx, entityId, periods[index]!));
    for (const member of people) {
      missing.push({
        runId: run.id,
        membershipId: member.id,
        name: fullName(member.user),
        year: run.periodYear,
        month: run.periodMonth,
        closed,
      });
    }
  }
  return missing;
};

/**
 * Give one person a draft payslip in every month they are missing from, oldest first so
 * each month counts the ones before it. A closed payroll is reopened for it, while the
 * attendance and leave lock stays on. Call `lockPayrollRuns` first.
 */
export const addMissingPayslips = async (
  tx: Tx,
  input: {
    entityId: string;
    membershipId: string;
    runId?: string;
    actorUserId: string;
    actorName: string | null;
  },
) => {
  const { entityId, membershipId, runId, actorUserId, actorName } = input;
  const missing = await findMissingPayslips(tx, entityId, { membershipId, runId });
  for (const { runId: id, name, year, month, closed } of missing) {
    const label = periodLabel(year, month);
    const run = await tx.payrollRun.findUniqueOrThrow({ where: { id } });
    if (run.closedAt) await tx.payrollRun.update({ where: { id }, data: { closedAt: null } });
    await calculateRun(tx, run, { actorUserId, membershipIds: [membershipId] });
    const payslip = await tx.payslip.findFirst({
      where: { runId: id, membershipId },
      select: { id: true },
    });
    if (!payslip) {
      const { excluded } = await tx.payrollRun.findUniqueOrThrow({ where: { id } });
      const reason = (excluded as ExcludedMember[]).find(
        (row) => row.membershipId === membershipId,
      )?.reason;
      throw new HttpError(
        409,
        `Could not add ${name} to ${label} payroll, so nothing was added. ${reason ?? ""}`.trim(),
      );
    }
    const entry = {
      organizationId: entityId,
      actorUserId,
      actorName,
      module: "payroll",
      feature: "payroll_run",
    };
    if (closed) {
      await writeAuditLog(tx, {
        ...entry,
        action: "UPDATE",
        entityType: "payroll_run",
        entityId: id,
        description: `Reopened ${label} payroll to add ${name}. Attendance and leave stay locked.`,
        changedFields: ["closedAt"],
        previousValues: { closedAt: run.closedAt!.toISOString() },
        updatedValues: { closedAt: null },
      });
    }
    await writeAuditLog(tx, {
      ...entry,
      action: "CREATE",
      entityType: "payslip",
      entityId: payslip.id,
      description: `Added ${name} to ${label} payroll.`,
    });
  }
  return missing;
};

/** Delete a run that has not paid anyone yet, handing its claims back to the queue. */
export const deleteRun = async (tx: Tx, run: PayrollRunRow, actorUserId: string) => {
  const published = await tx.payslip.count({ where: { runId: run.id, status: "published" } });
  if (published > 0) {
    throw new HttpError(409, "This payroll has published payslips and cannot be deleted.");
  }
  const slips = await tx.payslip.findMany({
    where: { runId: run.id },
    select: { id: true, membershipId: true },
  });
  await assertArrearsNotPaidElsewhere(
    tx,
    run,
    slips.map((slip) => slip.membershipId),
  );
  await releaseClaims(
    tx,
    slips.map((slip) => slip.id),
    actorUserId,
  );
  await tx.payrollRun.delete({ where: { id: run.id } });
};

/** One person's saved salaries that can still be paid this tax year, oldest first. */
export const loadSalaryVersions = async (
  tx: Pick<Tx, "employeeCompensation">,
  entityId: string,
  membershipId: string,
  since: string,
) =>
  (
    await tx.employeeCompensation.findMany({
      where: {
        entityId,
        membershipId,
        status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(since) } }],
      },
      include: {
        lines: {
          orderBy: { sortOrder: "asc" },
          include: { component: { select: { code: true, variablePay: true } } },
        },
      },
      orderBy: { effectiveFrom: "asc" },
    })
  ).map(compensationSlice);

/**
 * What the next payroll would owe one person in arrears, after a salary version
 * that reaches back into months that were already finalized.
 */
export const estimateArrears = async (
  tx: Tx,
  entityId: string,
  membershipId: string,
  /** A salary that is not saved yet, as if it were. */
  unsaved?: CompensationSlice,
  /** The unsaved salary takes over from every later one. */
  replaceLater = false,
) => {
  const org = await tx.organization.findUniqueOrThrow({
    where: { id: entityId },
    select: { fiscalYearStartMonth: true, timezone: true },
  });
  const today = todayInTimeZone(org.timezone?.trim() || "Asia/Kolkata");
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const lookbackStart = earliestPayoutStart(year, month);
  const periodEnd = payrollPeriod(year, month).end;
  const [member, settled, versions, leaves, holidays, workingDays, paid] = await Promise.all([
    tx.membership.findFirst({
      where: { id: membershipId, organizationId: entityId },
      select: {
        joinedOn: true,
        rejoinedOn: true,
        lastWorkingDay: true,
        employmentStints: { select: { startedOn: true, endedOn: true } },
      },
    }),
    tx.payslip.findMany({
      where: {
        entityId,
        membershipId,
        status: { in: SETTLED_STATUSES },
        run: { periodStart: { gte: toDate(lookbackStart) } },
      },
      select: {
        currency: true,
        publishedAt: true,
        finalizedAt: true,
        manualLopDays: true,
        unpaidLeaveDates: true,
        entityId: true,
        excludedComponentIds: true,
        lineChanges: true,
        tds: true,
        run: { select: { periodYear: true, periodMonth: true } },
        items: {
          where: { source: "structure", payFrequency: "monthly" },
          select: { componentId: true, section: true, label: true, amount: true },
        },
      },
    }),
    tx.employeeCompensation.findMany({
      where: {
        entityId,
        membershipId,
        status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
        effectiveFrom: { lte: toDate(periodEnd) },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(lookbackStart) } }],
      },
      include: {
        lines: {
          orderBy: { sortOrder: "asc" },
          include: { component: { select: { code: true, variablePay: true } } },
        },
      },
      orderBy: { effectiveFrom: "asc" },
    }),
    tx.leaveRequest.findMany({
      where: {
        organizationId: entityId,
        membershipId,
        status: "approved",
        leaveType: { paid: false },
        startDate: { lte: toDate(periodEnd) },
        endDate: { gte: toDate(lookbackStart) },
      },
      select: { startDate: true, endDate: true, startHalfDay: true, endHalfDay: true },
    }),
    holidayDatesInRange(tx, entityId, lookbackStart, periodEnd),
    workingDaysForOrg(tx, entityId),
    tx.payslipAdjustment.findMany({
      where: {
        arrearsFor: { not: null },
        payslip: { entityId, membershipId, status: { not: "skipped" } },
      },
      select: { arrearsFor: true, kind: true, amount: true },
    }),
  ]);
  if (!member || settled.length === 0) return [];
  const alreadyPaid = new Map<string, number>();
  for (const row of paid) {
    const signed = (decimalToNumber(row.amount) ?? 0) * (row.kind === "deduction" ? -1 : 1);
    alreadyPaid.set(row.arrearsFor!, (alreadyPaid.get(row.arrearsFor!) ?? 0) + signed);
  }
  const saved = versions.map((row) => compensationSlice(row));
  const slices = unsaved
    ? [
        ...saved.filter((slice) =>
          replaceLater
            ? slice.effectiveFrom < unsaved.effectiveFrom
            : slice.effectiveFrom !== unsaved.effectiveFrom,
        ),
        { ...unsaved, createdAt: new Date() },
      ]
    : saved;
  return arrearsDue({
    fiscalYearStartMonth: fiscalStartMonth(org.fiscalYearStartMonth),
    ...currentStint(member),
    earlierStints: earlierStints(member.employmentStints),
    versions: slices,
    unpaidLeave: unpaidLeaveByDate(
      leaves.map((row) => ({
        startDate: toDateOnly(row.startDate),
        endDate: toDateOnly(row.endDate),
        startHalfDay: row.startHalfDay,
        endHalfDay: row.endHalfDay,
      })),
      { holidays, workingDays },
    ),
    settled: settled.map((row) => ({
      year: row.run.periodYear,
      month: row.run.periodMonth,
      currency: row.currency,
      settledAt: row.finalizedAt ?? row.publishedAt,
      manualLopDays: decimalToNumber(row.manualLopDays) ?? 0,
      unpaidLeave: storedUnpaidLeave(row.unpaidLeaveDates),
      paidMonthlyNet: monthlyStructureNet(row.items, typedAmounts(row.lineChanges)),
      ...settledLineChanges(row, slices),
    })),
    alreadyPaid,
  });
};
