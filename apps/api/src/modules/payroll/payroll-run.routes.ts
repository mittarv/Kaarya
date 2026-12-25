import { Router, type Response } from "express";
import { z } from "zod";
import { actorDisplayName, logSensitiveRead, writeAuditLog } from "../../lib/audit.js";
import { seesSensitiveValuesPlain } from "../../lib/field-sensitivity.js";
import { toDate, todayInTimeZone } from "../../lib/date-only.js";
import { DEACTIVATED_EMPLOYMENT_STATUS } from "../../lib/employee-offboard.js";
import { HttpError } from "../../lib/http.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import {
  emailFinalPayslips,
  notifyPayrollAnniversaries,
  notifyPayslipsPublished,
} from "../notifications/events/payroll.js";
import { alertMonths, anniversariesInMonth, MAX_ALERT_MONTHS } from "./anniversaries.js";
import { COMPENSATION_TIMELINE_STATUSES, decimalToNumber } from "./payroll.helpers.js";
import {
  activePeriodLocks,
  addMissingPayslips,
  assertRunOpen,
  calculateRun,
  applyPayslipAction,
  componentIdList,
  deleteRun,
  findMissingPayslips,
  loadPayrollOnlyComponents,
  lockPayrollPeriod,
  lockPayrollRuns,
  periodLockActive,
  type ExcludedMember,
} from "./payroll-run.service.js";
import {
  isFinalSettlement,
  isHalfDayStep,
  PAYSLIP_ACTIONS,
  payrollClosedMessage,
  periodKey,
  periodLabel,
  periodLockFor,
  periodOpenForPayroll,
  toCsv,
} from "./payroll-run.rules.js";
import { NO_SALARY_THIS_MONTH, payrollPeriod } from "./payslip-calc.js";
import { instalmentsTakenOutside } from "./recurring-adjustments.js";
import { fileSafe, streamPayslipsZip } from "./payslip-bulk-download.js";
import { findStaleDrafts } from "./stale-drafts.js";
import { loadPayslipDetail, loadPayslipDetails, sendPayslipPdf } from "./payslip-read.js";
import { serializeAdjustmentComponent } from "./serialize-payroll.js";
import {
  serializeMissingMonth,
  serializePayslipSummary,
  serializeRun,
  type RunStatusCounts,
  type RunTotals,
} from "./serialize-payslip.js";

const router = Router();
const payrollOn = requireModuleEnabled("payroll");
const view = [requireAuth, requirePermission("payroll.view"), payrollOn] as const;
const create = [requireAuth, requirePermission("payroll.create"), payrollOn] as const;
const edit = [requireAuth, requirePermission("payroll.edit"), payrollOn] as const;
const remove = [requireAuth, requirePermission("payroll.delete"), payrollOn] as const;
const exportCsv = [requireAuth, requirePermission("payroll.export"), payrollOn] as const;
const ADJUSTMENT_KINDS = ["earning", "deduction", "reimbursement"] as const;

/** Large entities recalculate hundreds of payslips in one go. */
const RUN_TX = { timeout: 120_000, maxWait: 15_000 } as const;

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const fail = (res: Response, error: unknown) => {
  if (error instanceof HttpError) {
    res.status(error.status).json({ success: false, message: error.message });
    return true;
  }
  return false;
};

const audit = (
  req: AuthedRequest,
  input: {
    action: string;
    entityType: string;
    entityId: string;
    description: string;
    metadata?: Record<string, unknown>;
  },
) =>
  writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    module: "payroll",
    feature: "payroll_run",
    ...input,
  });

const findRun = (req: AuthedRequest) =>
  prisma.payrollRun.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
  });

const emptyCounts = (): RunStatusCounts => ({ draft: 0, finalized: 0, published: 0, skipped: 0 });
const emptyTotals = (): RunTotals => ({ employees: 0, paid: 0, byCurrency: [] });
const MONEY_KEYS = [
  "grossEarnings",
  "totalDeductions",
  "reimbursementTotal",
  "employerContributions",
  "netPay",
] as const;

/** Status counts for every run, and money totals over payslips that will be paid. */
const summarizeRuns = async (entityId: string, runs: Array<{ id: string; currency: string }>) => {
  const runIds = runs.map((run) => run.id);
  const groups = await prisma.payslip.groupBy({
    by: ["runId", "status", "currency"],
    where: { entityId, runId: { in: runIds } },
    _count: { _all: true },
    _sum: {
      grossEarnings: true,
      totalDeductions: true,
      reimbursementTotal: true,
      employerContributions: true,
      netPay: true,
    },
  });
  const byRun = new Map<string, { counts: RunStatusCounts; totals: RunTotals }>();
  for (const runId of runIds) byRun.set(runId, { counts: emptyCounts(), totals: emptyTotals() });
  for (const group of groups) {
    const entry = byRun.get(group.runId);
    if (!entry) continue;
    const status = group.status as keyof RunStatusCounts;
    if (status in entry.counts) entry.counts[status] += group._count._all;
    if (group.status === "skipped") continue;
    const totals = entry.totals;
    totals.employees += group._count._all;
    if (group.status === "published") totals.paid += group._count._all;
    let bucket = totals.byCurrency.find((row) => row.currency === group.currency);
    if (!bucket) {
      bucket = {
        currency: group.currency,
        grossEarnings: 0,
        totalDeductions: 0,
        reimbursementTotal: 0,
        employerContributions: 0,
        netPay: 0,
      };
      totals.byCurrency.push(bucket);
    }
    for (const key of MONEY_KEYS) {
      const add = Math.round((decimalToNumber(group._sum[key] as never) ?? 0) * 100);
      bucket[key] = (Math.round(bucket[key] * 100) + add) / 100;
    }
  }
  for (const run of runs) {
    byRun
      .get(run.id)!
      .totals.byCurrency.sort(
        (a, b) =>
          Number(b.currency === run.currency) - Number(a.currency === run.currency) ||
          a.currency.localeCompare(b.currency),
      );
  }
  return byRun;
};

/** People with no payslip who still work here; checked on read, as they may leave after a calculation. */
const withoutOffboarded = async (entityId: string, excluded: unknown) => {
  const rows = Array.isArray(excluded) ? (excluded as ExcludedMember[]) : [];
  if (rows.length === 0) return rows;
  const left = await prisma.membership.findMany({
    where: {
      organizationId: entityId,
      id: { in: rows.map((row) => row.membershipId) },
      employmentStatus: DEACTIVATED_EMPLOYMENT_STATUS,
    },
    select: { id: true },
  });
  const leftIds = new Set(left.map((row) => row.id));
  return rows.filter((row) => !leftIds.has(row.membershipId));
};

const runResponse = async (req: AuthedRequest, runId: string) => {
  const run = await prisma.payrollRun.findFirstOrThrow({
    where: { id: runId, entityId: req.organizationId! },
  });
  const [summary, payslips, locks, excluded, missing] = await Promise.all([
    summarizeRuns(req.organizationId!, [run]),
    prisma.payslip.findMany({ where: { runId: run.id } }),
    activePeriodLocks(prisma, req.organizationId!),
    withoutOffboarded(req.organizationId!, run.excluded),
    findMissingPayslips(prisma, req.organizationId!, { runId: run.id }),
  ]);
  const missingIds = new Set(missing.map((row) => row.membershipId));
  const entry = summary.get(run.id)!;
  const period = payrollPeriod(run.periodYear, run.periodMonth);
  const rows = payslips
    .map((row) => {
      const slip = serializePayslipSummary(row);
      const { lastWorkingDay, moved } = slip.employee;
      return { ...slip, finalSettlement: isFinalSettlement(lastWorkingDay, period, moved) };
    })
    .sort((a, b) => a.employee.name.localeCompare(b.employee.name));
  const periodLock = periodLockFor(locks, period);
  const closed = Boolean(periodLock) && Boolean(run.closedAt);
  const [org, joined] = await Promise.all([
    prisma.organization.findUniqueOrThrow({
      where: { id: req.organizationId! },
      select: { anniversaryAlertMonths: true },
    }),
    prisma.membership.findMany({
      where: {
        organizationId: req.organizationId!,
        id: { in: rows.map((row) => row.membershipId) },
      },
      select: { id: true, joinedOn: true },
    }),
  ]);
  const joinedOn = new Map(joined.map((row) => [row.id, row.joinedOn]));
  const anniversaries = anniversariesInMonth(
    rows.map((row) => ({
      membershipId: row.membershipId,
      name: row.employee.name,
      joinedOn: joinedOn.get(row.membershipId) ?? null,
    })),
    alertMonths(org.anniversaryAlertMonths),
    run.periodYear,
    run.periodMonth,
  );
  return {
    ...serializeRun(run, entry.counts, entry.totals),
    // They have a salary now, so they are listed as missing instead.
    excluded: excluded.filter(
      (row) => row.reason !== NO_SALARY_THIS_MONTH || !missingIds.has(row.membershipId),
    ),
    missingPeople: missing.map(({ membershipId, name }) => ({ membershipId, name })),
    anniversaries,
    periodLocked: Boolean(periodLock),
    periodLock,
    closed,
    closedMessage: closed ? payrollClosedMessage(run.periodYear, run.periodMonth) : null,
    payslips: rows,
  };
};

router.get("/", ...view, async (req: AuthedRequest, res) => {
  const runs = await prisma.payrollRun.findMany({
    where: { entityId: req.organizationId! },
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
  });
  const [summary, locks] = await Promise.all([
    summarizeRuns(req.organizationId!, runs),
    activePeriodLocks(prisma, req.organizationId!),
  ]);
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: req.organizationId! },
    select: { timezone: true, currency: true },
  });
  res.json({
    success: true,
    data: {
      today: todayInTimeZone(org.timezone?.trim() || "Asia/Kolkata"),
      currency: (org.currency || "INR").toUpperCase(),
      runs: runs.map((run) => {
        const entry = summary.get(run.id)!;
        const period = payrollPeriod(run.periodYear, run.periodMonth);
        return {
          ...serializeRun(run, entry.counts, entry.totals),
          periodLocked: Boolean(periodLockFor(locks, period)),
        };
      }),
    },
  });
});

const createSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
});

router.post("/", ...create, async (req: AuthedRequest, res) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Choose a month and year." });
    return;
  }
  const { year, month } = parsed.data;
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: req.organizationId! },
    select: { timezone: true, currency: true },
  });
  if (!periodOpenForPayroll(year, month, todayInTimeZone(org.timezone?.trim() || "Asia/Kolkata"))) {
    res.status(400).json({
      success: false,
      message: "Payroll can only be run for the current month or an earlier one.",
    });
    return;
  }
  const existing = await prisma.payrollRun.findFirst({
    where: { entityId: req.organizationId!, periodYear: year, periodMonth: month },
    select: { id: true },
  });
  if (existing) {
    res.status(409).json({
      success: false,
      code: "payroll_exists",
      message: `Payroll for ${periodLabel(year, month)} already exists.`,
      data: { id: existing.id },
    });
    return;
  }

  const period = payrollPeriod(year, month);
  let runId: string;
  try {
    // Read committed takes no gap locks, so two first payrolls started at once cannot deadlock.
    runId = await prisma.$transaction(
      async (tx) => {
        await lockPayrollRuns(tx, req.organizationId!);
        const run = await tx.payrollRun.create({
          data: {
            entityId: req.organizationId!,
            periodYear: year,
            periodMonth: month,
            periodStart: new Date(`${period.start}T00:00:00.000Z`),
            periodEnd: new Date(`${period.end}T00:00:00.000Z`),
            currency: (org.currency || "INR").toUpperCase(),
            excluded: [],
            calculatedAt: new Date(),
            createdByUserId: req.user!.id,
          },
        });
        await calculateRun(tx, run, { actorUserId: req.user!.id });
        return run.id;
      },
      { ...RUN_TX, isolationLevel: "ReadCommitted" },
    );
  } catch (error) {
    if ((error as { code?: string }).code === "P2002") {
      res.status(409).json({
        success: false,
        code: "payroll_exists",
        message: `Payroll for ${periodLabel(year, month)} already exists.`,
      });
      return;
    }
    throw error;
  }

  await audit(req, {
    action: "CREATE",
    entityType: "payroll_run",
    entityId: runId,
    description: `Started payroll for ${periodLabel(year, month)}.`,
  });
  const created = await runResponse(req, runId);
  void notifyAnniversaries(req, created);
  res.status(201).json({ success: true, data: created });
});

/** Custom range bulk download across multiple payroll runs. */
const handleRangeBulkDownload = async (req: AuthedRequest, res: Response) => {
  const body = req.body ?? {};
  const query = req.query ?? {};

  const fromStr =
    typeof body.from === "string"
      ? body.from.trim()
      : typeof query.from === "string"
        ? query.from.trim()
        : "";
  const toStr =
    typeof body.to === "string"
      ? body.to.trim()
      : typeof query.to === "string"
        ? query.to.trim()
        : "";
  if (!fromStr || !toStr) {
    res.status(400).json({
      success: false,
      message: "Please specify both 'from' and 'to' periods (format YYYY-MM).",
    });
    return;
  }

  const fromMatch = /^(\d{4})-(\d{1,2})$/.exec(fromStr);
  const toMatch = /^(\d{4})-(\d{1,2})$/.exec(toStr);
  if (!fromMatch || !toMatch) {
    res.status(400).json({
      success: false,
      message: "Invalid period format. Please use YYYY-MM (e.g. 2026-01).",
    });
    return;
  }

  const fromY = Number(fromMatch[1]);
  const fromM = Number(fromMatch[2]);
  const toY = Number(toMatch[1]);
  const toM = Number(toMatch[2]);
  const fromVal = fromY * 12 + fromM;
  const toVal = toY * 12 + toM;

  if (fromVal > toVal) {
    res.status(400).json({
      success: false,
      message: "'From' period cannot be later than 'To' period.",
    });
    return;
  }

  const departmentId =
    typeof body.departmentId === "string" && body.departmentId.trim()
      ? body.departmentId.trim()
      : typeof query.departmentId === "string" && query.departmentId.trim()
        ? query.departmentId.trim()
        : undefined;

  const candidateRuns = await prisma.payrollRun.findMany({
    where: { entityId: req.organizationId! },
    select: { id: true, periodYear: true, periodMonth: true },
  });

  const matchingRunIds = candidateRuns
    .filter((r) => {
      const v = r.periodYear * 12 + r.periodMonth;
      return v >= fromVal && v <= toVal;
    })
    .map((r) => r.id);

  if (matchingRunIds.length === 0) {
    res.status(404).json({
      success: false,
      message: `No payroll runs found between ${fromStr} and ${toStr}.`,
    });
    return;
  }

  const where: Prisma.PayslipWhereInput = {
    runId: { in: matchingRunIds },
    entityId: req.organizationId!,
    status: { in: ["finalized", "published"] },
  };

  if (departmentId) {
    where.membership = { departmentId };
  }

  const totalMatching = await prisma.payslip.count({ where });
  if (totalMatching === 0) {
    res.status(400).json({
      success: false,
      message: "No finalized or published payslips found in the selected range.",
    });
    return;
  }

  await audit(req, {
    action: "EXPORT",
    entityType: "payroll_run",
    entityId: req.organizationId!,
    description: `Bulk downloaded ${totalMatching} payslips as ZIP for range ${fromStr} to ${toStr}.`,
    metadata: {
      count: totalMatching,
      from: fromStr,
      to: toStr,
    },
  });

  const entity = await prisma.organization.findUnique({
    where: { id: req.organizationId! },
    select: { name: true },
  });
  const entityName = entity?.name || "payroll";
  const zipFileName = `payslips_${fileSafe(entityName)}_${fromStr}_to_${toStr}.zip`;

  const viewer = {
    organizationId: req.organizationId!,
    self: false,
    reveal: reveal(req),
    membershipRole: req.membershipRole,
    platformEntityAccess: req.platformEntityAccessActive,
  };

  await streamPayslipsZip({
    res,
    zipFileName,
    fetchBatch: (skip, take) => loadPayslipDetails(where, viewer, { skip, take }),
  });
};

router.get("/bulk-download", ...exportCsv, handleRangeBulkDownload);
router.post("/bulk-download", ...exportCsv, handleRangeBulkDownload);

const notifyAnniversaries = (req: AuthedRequest, run: Awaited<ReturnType<typeof runResponse>>) =>
  notifyPayrollAnniversaries(
    { id: run.id, entityId: req.organizationId!, label: run.label },
    run.anniversaries.length,
    { membershipId: req.membershipId ?? null, name: null },
  );

const anniversaryAlertsSchema = z.object({
  months: z.array(z.number().int().min(1).max(MAX_ALERT_MONTHS)).max(24),
});

router.get("/anniversary-alerts", ...edit, async (req: AuthedRequest, res) => {
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: req.organizationId! },
    select: { anniversaryAlertMonths: true },
  });
  res.json({ success: true, data: { months: alertMonths(org.anniversaryAlertMonths) } });
});

router.put("/anniversary-alerts", ...edit, async (req: AuthedRequest, res) => {
  const parsed = anniversaryAlertsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: `Enter whole months from 1 to ${MAX_ALERT_MONTHS}, such as 12 or 24.`,
    });
    return;
  }
  const months = alertMonths(parsed.data.months);
  await prisma.organization.update({
    where: { id: req.organizationId! },
    data: { anniversaryAlertMonths: months },
  });
  await audit(req, {
    action: "UPDATE",
    entityType: "organization",
    entityId: req.organizationId!,
    description: months.length
      ? `Set payroll anniversary alerts to ${months.join(", ")} months.`
      : "Turned off payroll anniversary alerts.",
  });
  res.json({ success: true, data: { months } });
});

router.get("/adjustment-components", ...edit, (req: AuthedRequest, res, next) => {
  return prisma.salaryComponent
    .findMany({
      where: {
        entityId: req.organizationId!,
        status: "active",
        deletedAt: null,
        componentType: { in: ["earning", "deduction"] },
      },
      select: { name: true, componentType: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    })
    .then((rows) => res.json({ success: true, data: rows.map(serializeAdjustmentComponent) }))
    .catch(next);
});

const addMissingSchema = z.object({
  membershipId: z.string().min(1).max(64),
  runId: z.string().min(1).max(64).optional(),
});

/** Adds one person to every payroll they are missing from, or only to `runId`. */
router.post("/add-missing", ...edit, async (req: AuthedRequest, res) => {
  const parsed = addMissingSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Choose who to add." });
    return;
  }
  const entityId = req.organizationId!;
  const { membershipId, runId } = parsed.data;
  const member = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId: entityId },
    select: { id: true },
  });
  if (!member) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  if (
    runId &&
    !(await prisma.payrollRun.findFirst({ where: { id: runId, entityId }, select: { id: true } }))
  ) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  try {
    const added = await prisma.$transaction(async (tx) => {
      await lockPayrollRuns(tx, entityId);
      return addMissingPayslips(tx, {
        entityId,
        membershipId,
        runId,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user!),
      });
    }, RUN_TX);
    res.json({
      success: true,
      data: {
        added: added.map(serializeMissingMonth),
        run: runId ? await runResponse(req, runId) : null,
      },
    });
  } catch (error) {
    if (fail(res, error)) return;
    throw error;
  }
});

router.get("/:id", ...view, async (req: AuthedRequest, res) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  res.json({ success: true, data: await runResponse(req, run.id) });
});

/** Drafts whose pay would change if they were recalculated now. */
router.get("/:id/changes", ...edit, async (req: AuthedRequest, res) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  // One transaction so every read sees the same moment. Payroll is not locked for it:
  // opening the page must not hold up someone finalizing.
  const data = await prisma.$transaction(async (tx) => {
    const period = payrollPeriod(run.periodYear, run.periodMonth);
    if (run.closedAt && (await periodLockActive(tx, run.entityId, period))) return [];
    return findStaleDrafts(tx, run, req.user!.id);
  }, RUN_TX);
  res.json({ success: true, data });
});

router.post("/:id/recalculate", ...edit, async (req: AuthedRequest, res) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  try {
    await prisma.$transaction(async (tx) => {
      await lockPayrollRuns(tx, run.entityId);
      const fresh = await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
      await assertRunOpen(tx, fresh);
      await calculateRun(tx, fresh, { actorUserId: req.user!.id });
    }, RUN_TX);
  } catch (error) {
    if (fail(res, error)) return;
    throw error;
  }
  await audit(req, {
    action: "UPDATE",
    entityType: "payroll_run",
    entityId: run.id,
    description: `Recalculated draft payslips for ${periodLabel(run.periodYear, run.periodMonth)}.`,
  });
  const recalculated = await runResponse(req, run.id);
  void notifyAnniversaries(req, recalculated);
  res.json({ success: true, data: recalculated });
});

router.post("/:id/lock", ...edit, async (req: AuthedRequest, res) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: run.entityId },
    select: { timezone: true },
  });
  const today = todayInTimeZone(org.timezone?.trim() || "Asia/Kolkata");
  let locked: boolean;
  try {
    locked = await prisma.$transaction(async (tx) => {
      await lockPayrollRuns(tx, run.entityId);
      const other = periodLockFor(
        await activePeriodLocks(tx, run.entityId),
        payrollPeriod(run.periodYear, run.periodMonth),
      );
      if (other) {
        throw new HttpError(
          409,
          `“${other.periodName}” already locks dates in this month. See Period locks.`,
        );
      }
      const fresh = await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
      return lockPayrollPeriod(tx, fresh, req.user!.id, today);
    }, RUN_TX);
  } catch (error) {
    if (fail(res, error)) return;
    throw error;
  }
  if (!locked) {
    res.status(409).json({
      success: false,
      message: "Publish or skip every payslip first. A month can be locked once it is over.",
    });
    return;
  }
  await audit(req, {
    action: "CREATE",
    entityType: "payroll_period_lock",
    entityId: run.id,
    description: `Locked leave and attendance for ${periodLabel(run.periodYear, run.periodMonth)}.`,
  });
  res.json({ success: true, data: await runResponse(req, run.id) });
});

const actionSchema = z.object({
  action: z.enum(PAYSLIP_ACTIONS),
  payslipIds: z.array(z.string().min(1)).min(1).max(5000),
  reason: z.string().trim().max(500).optional().nullable(),
  lockPeriod: z.boolean().optional(),
});

router.post("/:id/actions", ...edit, async (req: AuthedRequest, res) => {
  const parsed = actionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Select at least one payslip." });
    return;
  }
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  const { action, payslipIds, reason, lockPeriod } = parsed.data;
  const org = await prisma.organization.findUniqueOrThrow({
    where: { id: req.organizationId! },
    select: { timezone: true },
  });
  const today = todayInTimeZone(org.timezone?.trim() || "Asia/Kolkata");
  let outcome: {
    ids: string[];
    payslips: Array<{ id: string; membershipId: string }>;
    locked: boolean;
  };
  try {
    outcome = await prisma.$transaction(async (tx) => {
      await lockPayrollRuns(tx, run.entityId);
      const fresh = await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
      await assertRunOpen(tx, fresh);
      const result = await applyPayslipAction(tx, fresh, {
        action,
        payslipIds,
        actorUserId: req.user!.id,
        reason,
      });
      const locked =
        action === "publish" && lockPeriod
          ? await lockPayrollPeriod(tx, fresh, req.user!.id, today)
          : false;
      return { ...result, locked };
    }, RUN_TX);
  } catch (error) {
    if (fail(res, error)) return;
    throw error;
  }

  const label = periodLabel(run.periodYear, run.periodMonth);
  await audit(req, {
    action: action === "publish" ? "APPROVE" : "UPDATE",
    entityType: "payroll_run",
    entityId: run.id,
    description: `${action[0]!.toUpperCase()}${action.slice(1)} ${outcome.ids.length} payslip(s) for ${label}.${outcome.locked ? " Locked the payroll period." : ""}`,
  });
  if (action === "publish") {
    await notifyPayslipsPublished({ id: run.id, entityId: run.entityId, label }, outcome.payslips, {
      membershipId: req.membershipId ?? null,
      name: actorDisplayName(req.user!),
    });
    void emailFinalPayslips(
      { entityId: run.entityId, label, periodEnd: run.periodEnd },
      outcome.payslips,
    );
  }
  res.json({ success: true, data: await runResponse(req, run.id) });
});

router.delete("/:id", ...remove, async (req: AuthedRequest, res) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  try {
    await prisma.$transaction(async (tx) => {
      await lockPayrollRuns(tx, run.entityId);
      await deleteRun(tx, run, req.user!.id);
    }, RUN_TX);
  } catch (error) {
    if (fail(res, error)) return;
    throw error;
  }
  await audit(req, {
    action: "DELETE",
    entityType: "payroll_run",
    entityId: run.id,
    description: `Deleted payroll for ${periodLabel(run.periodYear, run.periodMonth)}.`,
  });
  res.json({ success: true });
});

router.get("/:id/export", ...exportCsv, async (req: AuthedRequest, res) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  const payslips = await prisma.payslip.findMany({ where: { runId: run.id } });
  const rows = payslips
    .map(serializePayslipSummary)
    .sort((a, b) => a.employee.name.localeCompare(b.employee.name));

  const lastDayOfPeriod = new Date(Date.UTC(run.periodYear, run.periodMonth, 0));
  const [costAssignments, revAssignments] = await Promise.all([
    prisma.membershipCostCenterAssignment.findMany({
      where: {
        organizationId: req.organizationId!,
        effectiveFrom: { lte: lastDayOfPeriod },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: lastDayOfPeriod } }],
      },
      include: { costCenter: { select: { name: true, code: true } } },
    }),
    prisma.membershipRevenueCenterAssignment.findMany({
      where: {
        organizationId: req.organizationId!,
        effectiveFrom: { lte: lastDayOfPeriod },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: lastDayOfPeriod } }],
      },
      include: { revenueCenter: { select: { name: true, code: true } } },
    }),
  ]);

  const costCenterByMembership = new Map(
    costAssignments.map((a) => [a.membershipId, `${a.costCenter.name} (${a.costCenter.code})`]),
  );
  const revCenterByMembership = new Map(
    revAssignments.map((a) => [
      a.membershipId,
      `${a.revenueCenter.name} (${a.revenueCenter.code})`,
    ]),
  );

  const csv = toCsv([
    [
      "Employee code",
      "Name",
      "Department",
      "Designation",
      "Cost center",
      "Revenue center",
      "Status",
      "Days in month",
      "Paid days",
      "Loss-of-pay days",
      "Gross earnings",
      "Deductions",
      "Reimbursements",
      "Net pay",
      "Employer contributions",
      "Currency",
    ],
    ...rows.map((row) => [
      row.employee.employeeNumber,
      row.employee.name,
      row.employee.department,
      row.employee.designation,
      costCenterByMembership.get(row.membershipId) ?? "",
      revCenterByMembership.get(row.membershipId) ?? "",
      row.status,
      row.daysInPeriod,
      row.paidDays,
      row.unpaidLeaveDays + row.manualLopDays,
      row.grossEarnings.toFixed(2),
      row.totalDeductions.toFixed(2),
      row.reimbursementTotal.toFixed(2),
      row.netPay.toFixed(2),
      row.employerContributions.toFixed(2),
      row.currency,
    ]),
  ]);
  await audit(req, {
    action: "EXPORT",
    entityType: "payroll_run",
    entityId: run.id,
    description: `Exported payroll for ${periodLabel(run.periodYear, run.periodMonth)}.`,
  });
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="payroll_${periodKey(run.periodYear, run.periodMonth)}.csv"`,
  );
  res.send(`\uFEFF${csv}\r\n`);
});

/** Bulk download payslips of a payroll run (all or selected) as a ZIP. */
const handleRunBulkDownload = async (req: AuthedRequest, res: Response) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  const body = req.body ?? {};
  const query = req.query ?? {};

  let payslipIds: string[] = [];
  if (Array.isArray(body.payslipIds)) {
    payslipIds = body.payslipIds.map(String).filter(Boolean);
  } else if (typeof query.payslipIds === "string" && query.payslipIds.trim()) {
    payslipIds = query.payslipIds
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  const departmentId =
    typeof body.departmentId === "string" && body.departmentId.trim()
      ? body.departmentId.trim()
      : typeof query.departmentId === "string" && query.departmentId.trim()
        ? query.departmentId.trim()
        : undefined;

  const where: Prisma.PayslipWhereInput = {
    runId: run.id,
    entityId: req.organizationId!,
    status: { in: ["finalized", "published"] },
  };

  if (payslipIds.length > 0) {
    where.id = { in: payslipIds };
  }
  if (departmentId) {
    where.membership = { departmentId };
  }

  const totalMatching = await prisma.payslip.count({ where });
  if (totalMatching === 0) {
    res.status(400).json({
      success: false,
      message:
        "No finalized or published payslips found to download. Draft and skipped payslips cannot be downloaded.",
    });
    return;
  }

  await audit(req, {
    action: "EXPORT",
    entityType: "payroll_run",
    entityId: run.id,
    description: `Bulk downloaded ${totalMatching} payslips as ZIP for ${periodLabel(run.periodYear, run.periodMonth)}.`,
    metadata: {
      count: totalMatching,
      period: `${run.periodYear}-${run.periodMonth}`,
    },
  });

  const entity = await prisma.organization.findUnique({
    where: { id: req.organizationId! },
    select: { name: true },
  });
  const entityName = entity?.name || "payroll";
  const monthStr = String(run.periodMonth).padStart(2, "0");
  const zipFileName = `payslips_${fileSafe(entityName)}_${run.periodYear}-${monthStr}.zip`;

  const viewer = {
    organizationId: req.organizationId!,
    self: false,
    reveal: reveal(req),
    membershipRole: req.membershipRole,
    platformEntityAccess: req.platformEntityAccessActive,
  };

  await streamPayslipsZip({
    res,
    zipFileName,
    fetchBatch: (skip, take) => loadPayslipDetails(where, viewer, { skip, take }),
  });
};

router.get("/:id/payslips/bulk-download", ...exportCsv, handleRunBulkDownload);
router.post("/:id/payslips/bulk-download", ...exportCsv, handleRunBulkDownload);

const reveal = (req: AuthedRequest) => (req.permissions ?? []).includes("people.reveal_sensitive");

export const auditPayslipRead = (
  req: AuthedRequest,
  slip: { id: string; membershipId: string },
) => {
  const opened =
    reveal(req) ||
    seesSensitiveValuesPlain({
      membershipRole: req.membershipRole,
      platformEntityAccess: req.platformEntityAccessActive,
    });
  if (!opened || !req.user) return Promise.resolve(null);
  return logSensitiveRead(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user.id,
    actorName: actorDisplayName(req.user),
    viewerMembershipId: req.membershipId,
    subjectMembershipId: slip.membershipId,
    source: "payslip",
    entityType: "payslip",
    entityId: slip.id,
    fieldKeys: ["taxIdentifier", "uan", "pfNumber", "esicNumber"],
    membershipIds: [slip.membershipId],
    description: "Opened payslip identity fields.",
    module: "payroll",
    feature: "payslip",
  });
};

/**
 * Optional components ("not for everyone") on the person's salary for the run's month,
 * with whether payroll switched each one off for this payslip.
 */
const withOptionalComponents = async <
  T extends { membershipId: string; runId: string; excludedComponentIds: string[] },
>(
  organizationId: string,
  slip: T,
) => {
  const run = await prisma.payrollRun.findFirst({
    where: { id: slip.runId, entityId: organizationId },
    select: { periodYear: true, periodMonth: true },
  });
  if (!run) return { ...slip, optionalComponents: [] };
  const period = payrollPeriod(run.periodYear, run.periodMonth);
  const salaries = await prisma.employeeCompensation.findMany({
    where: {
      entityId: organizationId,
      membershipId: slip.membershipId,
      status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
      effectiveFrom: { lte: toDate(period.end) },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDate(period.start) } }],
    },
    select: {
      optionalPayrollIds: true,
      lines: {
        where: { component: { appliesToAll: false } },
        select: { componentId: true, componentNameSnapshot: true },
      },
    },
  });
  const payrollIds = new Set(salaries.flatMap((row) => componentIdList(row.optionalPayrollIds)));
  const payrollOnly = payrollIds.size
    ? (await loadPayrollOnlyComponents(prisma, organizationId)).filter(
        (row) => !row.appliesToAll && payrollIds.has(row.id),
      )
    : [];
  const seen = new Map<string, string>();
  for (const line of salaries.flatMap((row) => row.lines))
    seen.set(line.componentId, line.componentNameSnapshot);
  for (const row of payrollOnly) seen.set(row.id, row.name);
  return {
    ...slip,
    optionalComponents: [...seen].map(([componentId, label]) => ({
      componentId,
      label,
      excluded: slip.excludedComponentIds.includes(componentId),
    })),
  };
};

router.get("/:id/payslips/:payslipId", ...view, async (req: AuthedRequest, res) => {
  const slip = await loadPayslipDetail(
    { id: paramId(req.params.payslipId), runId: paramId(req.params.id) },
    {
      organizationId: req.organizationId!,
      self: false,
      reveal: reveal(req),
      membershipRole: req.membershipRole,
      platformEntityAccess: req.platformEntityAccessActive,
    },
  );
  if (!slip) {
    res.status(404).json({ success: false, message: "Payslip not found." });
    return;
  }
  await auditPayslipRead(req, slip);
  res.json({ success: true, data: await withOptionalComponents(req.organizationId!, slip) });
});

router.get("/:id/payslips/:payslipId/pdf", ...view, async (req: AuthedRequest, res) => {
  const slip = await loadPayslipDetail(
    { id: paramId(req.params.payslipId), runId: paramId(req.params.id) },
    {
      organizationId: req.organizationId!,
      self: false,
      reveal: reveal(req),
      membershipRole: req.membershipRole,
      platformEntityAccess: req.platformEntityAccessActive,
    },
  );
  if (!slip) {
    res.status(404).json({ success: false, message: "Payslip not found." });
    return;
  }
  await auditPayslipRead(req, slip);
  await sendPayslipPdf(res, slip);
});

/** Edits on one draft payslip: lock the run, confirm it is still a draft, change, recalculate. */
const editDraft = async (
  req: AuthedRequest,
  res: Response,
  change: (
    tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
    payslip: { id: string; membershipId: string },
    run: { entityId: string; periodYear: number; periodMonth: number },
  ) => Promise<void | string>,
) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return false;
  }
  try {
    await prisma.$transaction(async (tx) => {
      await lockPayrollRuns(tx, run.entityId);
      await assertRunOpen(tx, await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id } }));
      const payslip = await tx.payslip.findFirst({
        where: { id: paramId(req.params.payslipId), runId: run.id },
        select: { id: true, membershipId: true, status: true },
      });
      if (!payslip) throw new HttpError(404, "Payslip not found.");
      if (payslip.status !== "draft") {
        throw new HttpError(409, "Only draft payslips can be changed. Reopen it first.");
      }
      const changedAdjustmentId = await change(tx, payslip, run);
      const fresh = await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
      await calculateRun(tx, fresh, {
        actorUserId: req.user!.id,
        membershipIds: [payslip.membershipId],
        checkAdjustmentId: changedAdjustmentId ?? undefined,
      });
    }, RUN_TX);
  } catch (error) {
    if (fail(res, error)) return false;
    throw error;
  }
  await audit(req, {
    action: "UPDATE",
    entityType: "payslip",
    entityId: paramId(req.params.payslipId),
    description: `Edited a draft payslip for ${periodLabel(run.periodYear, run.periodMonth)}.`,
  });
  return true;
};

const respondWithPayslip = async (req: AuthedRequest, res: Response) => {
  const slip = await loadPayslipDetail(
    { id: paramId(req.params.payslipId), runId: paramId(req.params.id) },
    {
      organizationId: req.organizationId!,
      self: false,
      reveal: reveal(req),
      membershipRole: req.membershipRole,
      platformEntityAccess: req.platformEntityAccessActive,
    },
  );
  if (!slip) {
    res.status(409).json({
      success: false,
      message: "This person no longer qualifies for this payroll, so the draft was removed.",
    });
    return;
  }
  await auditPayslipRead(req, slip);
  res.json({ success: true, data: await withOptionalComponents(req.organizationId!, slip) });
};

const dayCount = z.number().min(0).max(31).refine(isHalfDayStep, "Use whole or half days.");
const lopSchema = z
  .object({ manualLopDays: dayCount.optional(), extraDays: dayCount.optional() })
  .refine(
    (value) => value.manualLopDays !== undefined || value.extraDays !== undefined,
    "Enter loss-of-pay days or extra days worked.",
  );

router.patch("/:id/payslips/:payslipId", ...edit, async (req: AuthedRequest, res) => {
  const parsed = lopSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Enter loss-of-pay days between 0 and 31.",
    });
    return;
  }
  const done = await editDraft(req, res, async (tx, payslip) => {
    await tx.payslip.update({
      where: { id: payslip.id },
      data: {
        ...(parsed.data.manualLopDays !== undefined
          ? { manualLopDays: parsed.data.manualLopDays }
          : {}),
        ...(parsed.data.extraDays !== undefined ? { extraDays: parsed.data.extraDays } : {}),
      },
    });
  });
  if (done) await respondWithPayslip(req, res);
});

/** Deductions are never taxable; earnings default to taxable, reimbursements to not. */
const adjustmentTaxable = (kind: (typeof ADJUSTMENT_KINDS)[number], taxable?: boolean) =>
  kind === "deduction" ? false : (taxable ?? kind === "earning");

const adjustmentSchema = z.object({
  kind: z.enum(ADJUSTMENT_KINDS),
  label: z.string().trim().min(1, "Give the adjustment a name.").max(120),
  amount: z
    .number()
    .positive("Amount must be more than zero.")
    .max(100_000_000)
    .refine(
      (value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6,
      "Use at most two decimals.",
    ),
  taxable: z.boolean().optional(),
  note: z.string().trim().max(500).optional().nullable(),
});

const adjustmentWithMonthsSchema = adjustmentSchema.extend({
  months: z.number().int().min(1).max(60).optional(),
});

const newAdjustmentSchema = adjustmentWithMonthsSchema.refine(
  (value) => (value.months ?? 1) === 1 || value.kind !== "reimbursement",
  "A reimbursement cannot repeat. Add it on each payslip instead.",
);

router.post("/:id/payslips/:payslipId/adjustments", ...edit, async (req: AuthedRequest, res) => {
  const parsed = newAdjustmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Check the adjustment and try again.",
    });
    return;
  }
  const done = await editDraft(req, res, async (tx, payslip, run) => {
    const count = await tx.payslipAdjustment.count({ where: { payslipId: payslip.id } });
    if (count >= 50) throw new HttpError(409, "A payslip can have at most 50 adjustments.");
    const taxable = adjustmentTaxable(parsed.data.kind, parsed.data.taxable);
    // More than one month saves a plan; payroll adds the later instalments itself.
    const plan =
      (parsed.data.months ?? 1) > 1
        ? await tx.payrollRecurringAdjustment.create({
            data: {
              entityId: run.entityId,
              membershipId: payslip.membershipId,
              kind: parsed.data.kind,
              label: parsed.data.label,
              amount: parsed.data.amount,
              taxable,
              totalMonths: parsed.data.months!,
              startsFrom: periodKey(run.periodYear, run.periodMonth),
              createdByUserId: req.user!.id,
            },
            select: { id: true },
          })
        : null;
    const adjustment = await tx.payslipAdjustment.create({
      data: {
        payslipId: payslip.id,
        kind: parsed.data.kind,
        label: parsed.data.label,
        amount: parsed.data.amount,
        taxable,
        note: parsed.data.note || null,
        createdByUserId: req.user!.id,
        ...(plan ? { recurringId: plan.id, instalment: 1, instalments: 1 } : {}),
      },
      select: { id: true },
    });
    return adjustment.id;
  });
  if (done) await respondWithPayslip(req, res);
});

router.delete(
  "/:id/payslips/:payslipId/adjustments/:adjustmentId",
  ...edit,
  async (req: AuthedRequest, res) => {
    const done = await editDraft(req, res, async (tx, payslip, run) => {
      const where = { id: paramId(req.params.adjustmentId), payslipId: payslip.id };
      const adjustment = await tx.payslipAdjustment.findFirst({
        where,
        select: { arrearsFor: true, recurringId: true },
      });
      if (!adjustment) throw new HttpError(404, "Adjustment not found.");
      // A repeating line is skipped for this month (kept at zero, so the plan runs
      // a month longer) unless Finance asked to stop the plan altogether.
      if (adjustment.recurringId && req.query.stop === "true") {
        await tx.payrollRecurringAdjustment.updateMany({
          where: { id: adjustment.recurringId, entityId: run.entityId },
          data: { stoppedAt: new Date() },
        });
        await tx.payslipAdjustment.deleteMany({ where });
      } else if (adjustment.arrearsFor || adjustment.recurringId) {
        await tx.payslipAdjustment.updateMany({ where, data: { amount: 0 } });
      } else {
        await tx.payslipAdjustment.deleteMany({ where });
      }
    });
    if (done) await respondWithPayslip(req, res);
  },
);

router.patch(
  "/:id/payslips/:payslipId/adjustments/:adjustmentId",
  ...edit,
  async (req: AuthedRequest, res) => {
    const parsed = adjustmentWithMonthsSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Check the adjustment and try again.",
      });
      return;
    }
    const done = await editDraft(req, res, async (tx, payslip, run) => {
      const where = {
        id: paramId(req.params.adjustmentId),
        payslipId: payslip.id,
        amount: { gt: 0 },
      };
      const line = {
        kind: parsed.data.kind,
        label: parsed.data.label,
        amount: parsed.data.amount,
        taxable: adjustmentTaxable(parsed.data.kind, parsed.data.taxable),
      };
      const existing = await tx.payslipAdjustment.findFirst({
        where,
        select: { id: true, recurringId: true },
      });
      if (!existing) throw new HttpError(404, "Adjustment not found.");
      const { months } = parsed.data;
      if (months !== undefined && !existing.recurringId) {
        throw new HttpError(409, "Only a repeating item has months to change.");
      }
      // Editing a repeating line changes the plan, so later months follow it.
      if (existing.recurringId) {
        if (line.kind === "reimbursement") {
          throw new HttpError(409, "A repeating item cannot become a reimbursement.");
        }
        if (months !== undefined) {
          const taken = await tx.payslipAdjustment.findMany({
            where: {
              recurringId: existing.recurringId,
              amount: { gt: 0 },
              payslip: {
                entityId: run.entityId,
                membershipId: payslip.membershipId,
                ...instalmentsTakenOutside(run),
              },
            },
            select: { instalments: true },
          });
          const least = taken.reduce((sum, row) => sum + (row.instalments ?? 1), 1);
          if (months < least) {
            throw new HttpError(
              409,
              `${least} months are already taken, counting this payslip. Enter ${least} or more.`,
            );
          }
        }
        await tx.payrollRecurringAdjustment.update({
          where: { id: existing.recurringId },
          data: { ...line, ...(months !== undefined ? { totalMonths: months } : {}) },
        });
      }
      const updated = await tx.payslipAdjustment.updateMany({
        where,
        data: {
          ...line,
          ...(parsed.data.note !== undefined ? { note: parsed.data.note || null } : {}),
        },
      });
      if (updated.count === 0) throw new HttpError(404, "Adjustment not found.");
      return paramId(req.params.adjustmentId);
    });
    if (done) await respondWithPayslip(req, res);
  },
);

const optionalSwitchSchema = z.object({ excluded: z.boolean() });

router.patch(
  "/:id/payslips/:payslipId/components/:componentId",
  ...edit,
  async (req: AuthedRequest, res) => {
    const parsed = optionalSwitchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ success: false, message: "Say whether to pay it this month." });
      return;
    }
    const componentId = paramId(req.params.componentId);
    const done = await editDraft(req, res, async (tx, payslip) => {
      const component = await tx.salaryComponent.findFirst({
        where: { id: componentId, entityId: req.organizationId! },
        select: { id: true, appliesToAll: true },
      });
      if (!component || component.appliesToAll) {
        throw new HttpError(
          409,
          "Only components marked as not for every employee can be switched off for a month.",
        );
      }
      const current = await tx.payslip.findFirst({
        where: { id: payslip.id },
        select: { excludedComponentIds: true },
      });
      const ids = new Set(componentIdList(current?.excludedComponentIds));
      if (parsed.data.excluded) ids.add(component.id);
      else ids.delete(component.id);
      await tx.payslip.update({
        where: { id: payslip.id },
        data: { excludedComponentIds: [...ids] },
      });
    });
    if (done) await respondWithPayslip(req, res);
  },
);

export default router;
