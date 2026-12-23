import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import type { Prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";
import { calculatePayslip, payrollPeriod, type CompensationSliceLine } from "./payslip-calc.js";
import {
  currentStint,
  earlierStints,
  fiscalStartMonth,
  periodKey,
  periodLabel,
} from "./payroll-run.rules.js";
import {
  salaryTdsId,
  taxYearLabel,
  tdsDetailsFor,
  tdsDetailsSchema,
  tdsSettingsFor,
  type TdsDetails,
} from "./salary-tds.js";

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

export type TdsHistory = { paidIncome: number; withheld: number; settled: ReadonlySet<string> };
export const NO_TDS_HISTORY: TdsHistory = { paidIncome: 0, withheld: 0, settled: new Set() };

/** Taxable pay and TDS on finalized payslips of the tax year, per person. */
export const loadTdsHistory = async (
  db: Pick<Prisma.TransactionClient, "payslip">,
  input: { entityId: string; membershipIds: string[]; taxYear: number; before?: Date },
) => {
  const tdsId = salaryTdsId(input.entityId);
  const slips = await db.payslip.findMany({
    where: {
      entityId: input.entityId,
      membershipId: { in: input.membershipIds },
      currency: "INR",
      status: { in: ["finalized", "published"] },
      run: {
        periodStart: {
          gte: new Date(Date.UTC(input.taxYear, 3, 1)),
          lt: input.before ?? new Date(Date.UTC(input.taxYear + 1, 3, 1)),
        },
      },
    },
    select: {
      membershipId: true,
      run: { select: { periodYear: true, periodMonth: true } },
      items: {
        where: {
          OR: [
            { componentId: tdsId, section: "deduction" },
            { taxable: true, section: { in: ["earning", "reimbursement"] } },
          ],
        },
        select: { componentId: true, amount: true },
      },
    },
  });
  const byMember = new Map<string, TdsHistory>();
  for (const slip of slips) {
    const totals = byMember.get(slip.membershipId) ?? NO_TDS_HISTORY;
    const sum = (withheld: boolean) =>
      slip.items
        .filter((item) => (item.componentId === tdsId) === withheld)
        .reduce((total, item) => total + Number(item.amount), 0);
    byMember.set(slip.membershipId, {
      paidIncome: totals.paidIncome + sum(false),
      withheld: totals.withheld + sum(true),
      settled: new Set([...totals.settled, periodKey(slip.run.periodYear, slip.run.periodMonth)]),
    });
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
 * TDS on the next payslip that is not finalized yet, if this salary and these details are
 * saved. Uses the payslip calculator, so the form and the payslip agree.
 */
export const estimateTds = async (
  db: Pick<Prisma.TransactionClient, "payslip" | "organization" | "salaryComponent">,
  input: {
    entityId: string;
    member: Parameters<typeof currentStint>[0] & {
      id: string;
      employmentStints: Parameters<typeof earlierStints>[0];
    };
    salary: {
      annualCtc: number;
      currency: string;
      effectiveFrom: string;
      lines: CompensationSliceLine[];
    };
    details: TdsDetails | null;
    taxYear: number;
    today: string;
  },
) => {
  const { entityId, member, salary, details, taxYear } = input;
  const tdsId = salaryTdsId(entityId);
  const component = await db.salaryComponent.findFirst({
    where: { id: tdsId, entityId, status: "active", deletedAt: null },
    select: { tdsSettings: true },
  });
  if (!component) return null;
  const [org, history] = await Promise.all([
    db.organization.findUniqueOrThrow({
      where: { id: entityId },
      select: { fiscalYearStartMonth: true },
    }),
    loadTdsHistory(db, { entityId, membershipIds: [member.id], taxYear }),
  ]);
  const { paidIncome, withheld, settled } = history.get(member.id) ?? NO_TDS_HISTORY;
  let month = salary.effectiveFrom > input.today ? salary.effectiveFrom : input.today;
  month = month.slice(0, 7);
  while (settled.has(month)) {
    const [y, m] = month.split("-").map(Number) as [number, number];
    month = m === 12 ? periodKey(y + 1, 1) : periodKey(y, m + 1);
  }
  if (month > periodKey(taxYear + 1, 3)) return null;
  const [year, monthNumber] = month.split("-").map(Number) as [number, number];
  const result = calculatePayslip({
    year,
    month: monthNumber,
    fiscalYearStartMonth: fiscalStartMonth(org.fiscalYearStartMonth),
    ...currentStint(member),
    earlierStints: earlierStints(member.employmentStints),
    slices: [
      {
        compensationId: "preview",
        effectiveFrom: `${month}-01`,
        effectiveTo: null,
        annualCtc: salary.annualCtc,
        currency: salary.currency,
        lines: salary.lines,
      },
    ],
    unpaidLeave: new Map(),
    manualLopDays: 0,
    adjustments: [],
    reimbursements: [],
    tds: {
      id: tdsId,
      year: taxYear,
      ...tdsSettingsFor(component.tdsSettings, taxYear),
      details,
      paidIncome,
      withheld,
      notes: [],
    },
  });
  if (!result.ok) return null;
  return {
    month: periodLabel(year, monthNumber),
    working: result.tds,
    problem: result.notes.find((note) => note.code === "tds_surcharge")?.message ?? null,
  };
};
