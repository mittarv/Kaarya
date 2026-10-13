import { Router, type Response } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { todayInTimeZone } from "../../lib/date-only.js";
import { HttpError } from "../../lib/http.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { notifyPayslipsPublished } from "../notifications/events/payroll.js";
import { decimalToNumber } from "./payroll.helpers.js";
import {
  calculateRun,
  applyPayslipAction,
  deleteRun,
  lockPayrollPeriod,
  lockRun,
  type PayrollRunRow,
} from "./payroll-run.service.js";
import {
  isHalfDayStep,
  PAYSLIP_ACTIONS,
  periodKey,
  periodLabel,
  periodOpenForPayroll,
  toCsv,
} from "./payroll-run.rules.js";
import { payrollPeriod } from "./payslip-calc.js";
import { loadPayslipDetail, sendPayslipPdf } from "./payslip-read.js";
import {
  serializePayslipSummary,
  serializeRun,
  type RunStatusCounts,
  type RunTotals,
} from "./serialize-payslip.js";

const router = Router();
const view = [requireAuth, requirePermission("payroll.view")] as const;
const create = [requireAuth, requirePermission("payroll.create")] as const;
const edit = [requireAuth, requirePermission("payroll.edit")] as const;
const remove = [requireAuth, requirePermission("payroll.delete")] as const;
const exportCsv = [requireAuth, requirePermission("payroll.export")] as const;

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
  input: { action: string; entityType: string; entityId: string; description: string },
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
const emptyTotals = (): RunTotals => ({
  employees: 0,
  grossEarnings: 0,
  totalDeductions: 0,
  reimbursementTotal: 0,
  employerContributions: 0,
  netPay: 0,
});

/** Status counts for every run, and money totals over payslips that will be paid. */
const summarizeRuns = async (entityId: string, runIds: string[]) => {
  const groups = await prisma.payslip.groupBy({
    by: ["runId", "status"],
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
    const add = (value: unknown) => Math.round((decimalToNumber(value as never) ?? 0) * 100);
    const totals = entry.totals;
    totals.employees += group._count._all;
    totals.grossEarnings =
      (Math.round(totals.grossEarnings * 100) + add(group._sum.grossEarnings)) / 100;
    totals.totalDeductions =
      (Math.round(totals.totalDeductions * 100) + add(group._sum.totalDeductions)) / 100;
    totals.reimbursementTotal =
      (Math.round(totals.reimbursementTotal * 100) + add(group._sum.reimbursementTotal)) / 100;
    totals.employerContributions =
      (Math.round(totals.employerContributions * 100) + add(group._sum.employerContributions)) /
      100;
    totals.netPay = (Math.round(totals.netPay * 100) + add(group._sum.netPay)) / 100;
  }
  return byRun;
};

const periodLocked = async (entityId: string, run: { periodStart: Date; periodEnd: Date }) =>
  Boolean(
    await prisma.payrollPeriodLock.findFirst({
      where: {
        organizationId: entityId,
        locked: true,
        startDate: { lte: run.periodEnd },
        endDate: { gte: run.periodStart },
      },
      select: { id: true },
    }),
  );

const runResponse = async (req: AuthedRequest, runId: string) => {
  const run = await prisma.payrollRun.findFirstOrThrow({
    where: { id: runId, entityId: req.organizationId! },
  });
  const [summary, payslips, locked] = await Promise.all([
    summarizeRuns(req.organizationId!, [run.id]),
    prisma.payslip.findMany({ where: { runId: run.id } }),
    periodLocked(req.organizationId!, run),
  ]);
  const entry = summary.get(run.id)!;
  const rows = payslips
    .map(serializePayslipSummary)
    .sort((a, b) => a.employee.name.localeCompare(b.employee.name));
  return { ...serializeRun(run, entry.counts, entry.totals), periodLocked: locked, payslips: rows };
};

router.get("/", ...view, async (req: AuthedRequest, res) => {
  const runs = await prisma.payrollRun.findMany({
    where: { entityId: req.organizationId! },
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
  });
  const summary = await summarizeRuns(
    req.organizationId!,
    runs.map((run) => run.id),
  );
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
        return serializeRun(run, entry.counts, entry.totals);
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
    runId = await prisma.$transaction(async (tx) => {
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
    }, RUN_TX);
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
  res.status(201).json({ success: true, data: await runResponse(req, runId) });
});

router.get("/:id", ...view, async (req: AuthedRequest, res) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  res.json({ success: true, data: await runResponse(req, run.id) });
});

router.post("/:id/recalculate", ...edit, async (req: AuthedRequest, res) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return;
  }
  await prisma.$transaction(async (tx) => {
    await lockRun(tx, run.id);
    const fresh = await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
    await calculateRun(tx, fresh, { actorUserId: req.user!.id });
  }, RUN_TX);
  await audit(req, {
    action: "UPDATE",
    entityType: "payroll_run",
    entityId: run.id,
    description: `Recalculated draft payslips for ${periodLabel(run.periodYear, run.periodMonth)}.`,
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
  let outcome: {
    ids: string[];
    payslips: Array<{ id: string; membershipId: string }>;
    locked: boolean;
  };
  try {
    outcome = await prisma.$transaction(async (tx) => {
      await lockRun(tx, run.id);
      const fresh = (await tx.payrollRun.findUniqueOrThrow({
        where: { id: run.id },
      })) as PayrollRunRow;
      const result = await applyPayslipAction(tx, fresh, {
        action,
        payslipIds,
        actorUserId: req.user!.id,
        reason,
      });
      const locked =
        action === "publish" && lockPeriod
          ? await lockPayrollPeriod(tx, fresh, req.user!.id)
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
      await lockRun(tx, run.id);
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
  const csv = toCsv([
    [
      "Employee code",
      "Name",
      "Department",
      "Designation",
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

const reveal = (req: AuthedRequest) => (req.permissions ?? []).includes("people.reveal_sensitive");

router.get("/:id/payslips/:payslipId", ...view, async (req: AuthedRequest, res) => {
  const slip = await loadPayslipDetail(
    { id: paramId(req.params.payslipId), runId: paramId(req.params.id) },
    { organizationId: req.organizationId!, self: false, reveal: reveal(req) },
  );
  if (!slip) {
    res.status(404).json({ success: false, message: "Payslip not found." });
    return;
  }
  res.json({ success: true, data: slip });
});

router.get("/:id/payslips/:payslipId/pdf", ...view, async (req: AuthedRequest, res) => {
  const slip = await loadPayslipDetail(
    { id: paramId(req.params.payslipId), runId: paramId(req.params.id) },
    { organizationId: req.organizationId!, self: false, reveal: reveal(req) },
  );
  if (!slip) {
    res.status(404).json({ success: false, message: "Payslip not found." });
    return;
  }
  await sendPayslipPdf(res, slip);
});

/** Edits on one draft payslip: lock the run, confirm it is still a draft, change, recalculate. */
const editDraft = async (
  req: AuthedRequest,
  res: Response,
  change: (
    tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
    payslip: { id: string; membershipId: string },
  ) => Promise<void>,
) => {
  const run = await findRun(req);
  if (!run) {
    res.status(404).json({ success: false, message: "Payroll not found." });
    return false;
  }
  try {
    await prisma.$transaction(async (tx) => {
      await lockRun(tx, run.id);
      const payslip = await tx.payslip.findFirst({
        where: { id: paramId(req.params.payslipId), runId: run.id },
        select: { id: true, membershipId: true, status: true },
      });
      if (!payslip) throw new HttpError(404, "Payslip not found.");
      if (payslip.status !== "draft") {
        throw new HttpError(409, "Only draft payslips can be changed. Reopen it first.");
      }
      await change(tx, payslip);
      const fresh = await tx.payrollRun.findUniqueOrThrow({ where: { id: run.id } });
      await calculateRun(tx, fresh, {
        actorUserId: req.user!.id,
        membershipIds: [payslip.membershipId],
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
    { organizationId: req.organizationId!, self: false, reveal: reveal(req) },
  );
  if (!slip) {
    res.status(409).json({
      success: false,
      message: "This person no longer qualifies for this payroll, so the draft was removed.",
    });
    return;
  }
  res.json({ success: true, data: slip });
};

const lopSchema = z.object({
  manualLopDays: z.number().min(0).max(31).refine(isHalfDayStep, "Use whole or half days."),
});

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
      data: { manualLopDays: parsed.data.manualLopDays },
    });
  });
  if (done) await respondWithPayslip(req, res);
});

const adjustmentSchema = z.object({
  kind: z.enum(["earning", "deduction"]),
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

router.post("/:id/payslips/:payslipId/adjustments", ...edit, async (req: AuthedRequest, res) => {
  const parsed = adjustmentSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Check the adjustment and try again.",
    });
    return;
  }
  const done = await editDraft(req, res, async (tx, payslip) => {
    const count = await tx.payslipAdjustment.count({ where: { payslipId: payslip.id } });
    if (count >= 50) throw new HttpError(409, "A payslip can have at most 50 adjustments.");
    await tx.payslipAdjustment.create({
      data: {
        payslipId: payslip.id,
        kind: parsed.data.kind,
        label: parsed.data.label,
        amount: parsed.data.amount,
        taxable: parsed.data.kind === "earning" ? (parsed.data.taxable ?? true) : false,
        note: parsed.data.note || null,
        createdByUserId: req.user!.id,
      },
    });
  });
  if (done) await respondWithPayslip(req, res);
});

router.delete(
  "/:id/payslips/:payslipId/adjustments/:adjustmentId",
  ...edit,
  async (req: AuthedRequest, res) => {
    const done = await editDraft(req, res, async (tx, payslip) => {
      const removed = await tx.payslipAdjustment.deleteMany({
        where: { id: paramId(req.params.adjustmentId), payslipId: payslip.id },
      });
      if (removed.count === 0) throw new HttpError(404, "Adjustment not found.");
    });
    if (done) await respondWithPayslip(req, res);
  },
);

export default router;
