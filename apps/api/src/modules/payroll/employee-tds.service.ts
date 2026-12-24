import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import type { Prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import { calculatePayslip, payrollPeriod, type CompensationSlice } from "./payslip-calc.js";
import {
  currentStint,
  earlierStints,
  fiscalStartMonth,
  periodKey,
  periodLabel,
} from "./payroll-run.rules.js";
import {
  isTdsLabel,
  salaryTdsId,
  taxYearLabel,
  tdsDetailsFor,
  tdsDetailsSchema,
  tdsSettingsFor,
  type TdsDetails,
} from "./salary-tds.js";
import { taxYearPayslips } from "./tax-year-payslips.js";

/** Newest tax year first, and within a year the newest save first. */
export const TDS_NEWEST_FIRST = [
  { taxYear: "desc" },
  { createdAt: "desc" },
  { id: "desc" },
] satisfies Prisma.EmployeeTdsOrderByWithRelationInput[];

const auditFields = (year: number, details: TdsDetails | null) => ({
  tdsYear: taxYearLabel(year),
  tdsOwnPay: details?.ownPay ?? 0,
  tdsOwnTax: details?.ownTax ?? 0,
  tdsPreviousCompany: details?.previousCompany ?? null,
  tdsPreviousPay: details?.previousPay ?? 0,
  tdsPreviousTax: details?.previousTax ?? 0,
});

/** Every save is a new row, so the rows are the history. Saving the same details adds nothing. */
export const saveTdsDetails = async (
  tx: Prisma.TransactionClient,
  req: AuthedRequest,
  input: { membershipId: string; memberName: string; year: number; details: TdsDetails },
) => {
  const entityId = req.organizationId!;
  const rows = await tx.employeeTds.findMany({
    where: { entityId, membershipId: input.membershipId, taxYear: input.year },
    orderBy: TDS_NEWEST_FIRST,
    take: 1,
  });
  const before = tdsDetailsFor(rows, input.year);
  const diff = snapshotDiff(
    auditFields(input.year, before),
    auditFields(input.year, input.details),
  );
  if (diff.changedFields.length === 0) return;
  await tx.employeeTds.create({
    data: {
      entityId,
      membershipId: input.membershipId,
      taxYear: input.year,
      details: input.details,
      createdByUserId: req.user!.id,
      createdByName: actorDisplayName(req.user!) ?? "Unknown",
    },
  });
  await writeAuditLog(tx, {
    organizationId: entityId,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: rows.length ? "UPDATE" : "CREATE",
    entityType: "employee_tds",
    entityId: input.membershipId,
    module: "payroll",
    feature: "salary_structure",
    description: `Saved TDS details of ${input.memberName} for ${taxYearLabel(input.year)}.`,
    ...diff,
  });
};

export const serializeTdsHistory = (
  rows: Array<{
    id: string;
    taxYear: number;
    details: unknown;
    createdByName: string;
    createdAt: Date;
  }>,
  reveal: boolean,
) =>
  rows.map((row) => ({
    id: row.id,
    yearLabel: taxYearLabel(row.taxYear),
    details: reveal ? (tdsDetailsSchema.safeParse(row.details).data ?? null) : null,
    savedBy: row.createdByName,
    savedAt: row.createdAt.toISOString(),
  }));

export type TdsHistory = {
  paidIncome: number;
  withheld: number;
  /** Months this entity settled. */
  settled: ReadonlySet<string>;
  /** Last months in earlier entities that are not finalized there, as "May 2026 from Entity A". */
  waitingFor: string[];
};
export const NO_TDS_HISTORY: TdsHistory = {
  paidIncome: 0,
  withheld: 0,
  settled: new Set(),
  waitingFor: [],
};

/**
 * Taxable pay and TDS on finalized payslips of the tax year, per person. TDS taken under
 * another name, before TDS (India) was switched on, counts too, so it is never taken again.
 * For someone who moved here, the earlier entity's payslips count as if this entity paid them.
 */
export const loadTdsHistory = async (
  db: Pick<Prisma.TransactionClient, "payslip" | "membership" | "employeeMove">,
  input: { entityId: string; membershipIds: string[]; taxYear: number; before?: Date },
) => {
  const { where, ownerOf, lastMonths } = await taxYearPayslips(db, input);
  const slips = await db.payslip.findMany({
    where,
    select: {
      entityId: true,
      membershipId: true,
      run: { select: { periodYear: true, periodMonth: true } },
      items: {
        where: {
          OR: [
            { section: "deduction" },
            { taxable: true, section: { in: ["earning", "reimbursement"] } },
          ],
        },
        select: { componentId: true, section: true, label: true, amount: true },
      },
    },
  });
  const byMember = new Map<string, TdsHistory>();
  for (const slip of slips) {
    const owner = ownerOf(slip.membershipId);
    const totals = byMember.get(owner) ?? NO_TDS_HISTORY;
    const tdsId = salaryTdsId(slip.entityId);
    const sum = (items: typeof slip.items) =>
      items.reduce((total, item) => total + Number(item.amount), 0);
    const deductions = slip.items.filter((item) => item.section === "deduction");
    const income = slip.items.filter((item) => item.section !== "deduction");
    byMember.set(owner, {
      ...totals,
      paidIncome: totals.paidIncome + sum(income),
      withheld:
        totals.withheld +
        sum(deductions.filter((item) => item.componentId === tdsId || isTdsLabel(item.label))),
      settled:
        owner === slip.membershipId
          ? new Set([...totals.settled, periodKey(slip.run.periodYear, slip.run.periodMonth)])
          : totals.settled,
    });
  }
  if (lastMonths.length) {
    const decided = await db.payslip.findMany({
      where: {
        status: { in: ["finalized", "published", "skipped"] },
        OR: lastMonths.map(({ organizationId, membershipId, periodYear, periodMonth }) => ({
          entityId: organizationId,
          membershipId,
          run: { periodYear, periodMonth },
        })),
      },
      select: { membershipId: true },
    });
    const done = new Set(decided.map((slip) => slip.membershipId));
    for (const last of lastMonths) {
      if (done.has(last.membershipId)) continue;
      const totals = byMember.get(last.owner) ?? NO_TDS_HISTORY;
      byMember.set(last.owner, {
        ...totals,
        waitingFor: [
          ...totals.waitingFor,
          `${periodLabel(last.periodYear, last.periodMonth)} from ${last.organizationName}`,
        ],
      });
    }
  }
  return byMember;
};

/** Months of the tax year before `before` (YYYY-MM) that this person worked but have no finalized payslip. */
export const monthsWithoutPayslip = (input: {
  taxYear: number;
  before: string;
  joinedOn: string | null;
  settled: ReadonlySet<string>;
}) => {
  const months: string[] = [];
  for (let at = 0; at < 12; at += 1) {
    const [year, month] = [input.taxYear + (at > 8 ? 1 : 0), ((at + 3) % 12) + 1];
    const key = periodKey(year, month);
    if (key >= input.before) break;
    if (input.joinedOn && payrollPeriod(year, month).end < input.joinedOn) continue;
    if (!input.settled.has(key)) months.push(periodLabel(year, month));
  }
  return months;
};

/**
 * TDS on the first payslip this salary is paid on, if it and these details are saved. Months
 * before it that are not finalized are worked out first, on the salary they will be paid with.
 * Uses the payslip calculator, so the form and the payslip agree.
 */
export const estimateTds = async (
  db: Pick<
    Prisma.TransactionClient,
    "payslip" | "payslipItem" | "organization" | "salaryComponent" | "membership" | "employeeMove"
  >,
  input: {
    entityId: string;
    member: Parameters<typeof currentStint>[0] & {
      id: string;
      employmentStints: Parameters<typeof earlierStints>[0];
    };
    salary: CompensationSlice;
    /** Salaries already saved for this person. */
    versions: CompensationSlice[];
    /** Owed for months already published, paid with the next payslip. */
    arrears: number;
    details: TdsDetails | null;
    taxYear: number;
    today: string;
  },
) => {
  const { entityId, member, salary, versions, details, taxYear } = input;
  const tdsId = salaryTdsId(entityId);
  const component = await db.salaryComponent.findFirst({
    where: { id: tdsId, entityId, status: "active", deletedAt: null },
    select: { tdsSettings: true },
  });
  if (!component) return null;
  const [org, history, paidOnce] = await Promise.all([
    db.organization.findUniqueOrThrow({
      where: { id: entityId },
      select: { fiscalYearStartMonth: true },
    }),
    loadTdsHistory(db, { entityId, membershipIds: [member.id], taxYear }),
    db.payslipItem.findMany({
      where: {
        source: "structure",
        section: "earning",
        payFrequency: "once",
        payslip: {
          entityId,
          membershipId: member.id,
          status: { in: ["finalized", "published"] },
        },
      },
      select: { componentId: true },
    }),
  ]);
  const { paidIncome, withheld, settled } = history.get(member.id) ?? NO_TDS_HISTORY;
  const paidOnceIds = new Set(paidOnce.flatMap((item) => item.componentId ?? []));
  const timeline = [
    ...versions.filter((version) => version.effectiveFrom !== salary.effectiveFrom),
    salary,
  ];
  const last = periodKey(taxYear + 1, 3);
  const startsIn = salary.effectiveFrom.slice(0, 7);
  let month = [input.today.slice(0, 7), periodKey(taxYear, 4)].sort()[1]!;
  let arrears = input.arrears;
  let [laterIncome, laterTds] = [0, 0];
  while (month <= last) {
    const [year, monthNumber] = month.split("-").map(Number) as [number, number];
    const next = monthNumber === 12 ? periodKey(year + 1, 1) : periodKey(year, monthNumber + 1);
    if (settled.has(month)) {
      month = next;
      continue;
    }
    const { end } = payrollPeriod(year, monthNumber);
    const result = calculatePayslip({
      year,
      month: monthNumber,
      fiscalYearStartMonth: fiscalStartMonth(org.fiscalYearStartMonth),
      ...currentStint(member),
      earlierStints: earlierStints(member.employmentStints),
      // Payroll does not know a raise before its month, so neither does this.
      slices: timeline.filter((slice) => slice.effectiveFrom <= end),
      unpaidLeave: new Map(),
      manualLopDays: 0,
      adjustments: arrears
        ? [
            {
              id: "arrears",
              kind: arrears > 0 ? "earning" : "deduction",
              label: "Arrears",
              amount: Math.abs(arrears),
              taxable: true,
            },
          ]
        : [],
      reimbursements: [],
      paidOnceComponentIds: paidOnceIds,
      tds: {
        id: tdsId,
        year: taxYear,
        ...tdsSettingsFor(component.tdsSettings, taxYear),
        details,
        paidIncome: paidIncome + laterIncome,
        withheld: withheld + laterTds,
        notes: [],
      },
    });
    if (result.ok && result.tds) {
      const { tds } = result;
      if (month >= startsIn) {
        return {
          month: periodLabel(year, monthNumber),
          working: {
            ...tds,
            paidIncome,
            expected: tds.expected + laterIncome,
            withheld,
            /** TDS on months before this one that are not finalized yet. */
            withheldLater: laterTds,
          },
        };
      }
      laterIncome += tds.thisMonth;
      laterTds += tds.amount;
      arrears = 0;
      for (const item of result.items) {
        if (item.payFrequency === "once" && item.componentId) paidOnceIds.add(item.componentId);
      }
    }
    month = next;
  }
  return null;
};
