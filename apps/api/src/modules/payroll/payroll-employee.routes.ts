import { Router, type Response } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requireAnyPermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { fileSafe, streamPayslipsZip } from "./payslip-bulk-download.js";
import { loadPayslipDetails } from "./payslip-read.js";
import { serializePayslipSummary } from "./serialize-payslip.js";
import { periodLabel } from "./payroll-run.rules.js";

const router = Router();
const payrollOn = requireModuleEnabled("payroll");
const view = [
  requireAuth,
  requireAnyPermission("payroll.view", "payroll.export"),
  payrollOn,
] as const;
const exportPerm = [
  requireAuth,
  requireAnyPermission("payroll.view", "payroll.export"),
  payrollOn,
] as const;

const paramId = (value: string | string[] | undefined) => String(value ?? "");

/** List employee payslips for admin/finance (finalized and published). */
router.get("/:membershipId/payslips", ...view, async (req: AuthedRequest, res) => {
  const membershipId = paramId(req.params.membershipId);
  const rows = await prisma.payslip.findMany({
    where: {
      entityId: req.organizationId!,
      membershipId,
      status: { in: ["finalized", "published"] },
    },
    include: { run: { select: { periodYear: true, periodMonth: true } } },
    orderBy: [{ run: { periodYear: "desc" } }, { run: { periodMonth: "desc" } }],
  });

  const years = [...new Set(rows.map((row) => row.run.periodYear))].sort((a, b) => b - a);

  res.json({
    success: true,
    data: {
      years,
      payslips: rows.map((row) => ({
        ...serializePayslipSummary(row),
        period: {
          year: row.run.periodYear,
          month: row.run.periodMonth,
          label: periodLabel(row.run.periodYear, row.run.periodMonth),
        },
      })),
    },
  });
});

/** Download employee payslips across date range as a ZIP. */
const handleEmployeeBulkDownload = async (req: AuthedRequest, res: Response) => {
  const membershipId = paramId(req.params.membershipId);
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

  const candidateRows = await prisma.payslip.findMany({
    where: {
      entityId: req.organizationId!,
      membershipId,
      status: { in: ["finalized", "published"] },
    },
    include: {
      run: { select: { periodYear: true, periodMonth: true } },
      membership: { select: { employeeNumber: true } },
    },
    orderBy: [{ run: { periodYear: "desc" } }, { run: { periodMonth: "desc" } }],
  });

  const matchingRows = candidateRows.filter((row) => {
    const val = row.run.periodYear * 12 + row.run.periodMonth;
    return val >= fromVal && val <= toVal;
  });

  if (matchingRows.length === 0) {
    res.status(404).json({
      success: false,
      message: `No finalized or published payslips found for this employee between ${fromStr} and ${toStr}.`,
    });
    return;
  }

  const matchingIds = matchingRows.map((r) => r.id);
  const slips = await loadPayslipDetails(
    { id: { in: matchingIds }, entityId: req.organizationId! },
    {
      organizationId: req.organizationId!,
      self: false,
      reveal: Boolean(req.permissions?.includes("people.reveal_sensitive")),
      membershipRole: req.membershipRole,
      platformEntityAccess: req.platformEntityAccessActive,
    },
  );

  const employeeNumber = matchingRows[0]?.membership?.employeeNumber || membershipId;
  const zipFileName = `payslips_${fileSafe(employeeNumber)}_${fromStr}_to_${toStr}.zip`;

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user?.id ?? null,
    actorName: actorDisplayName(req.user),
    action: "EXPORT",
    module: "payroll",
    feature: "payroll_runs",
    entityType: "payslip",
    entityId: membershipId,
    description: `Downloaded ${slips.length} payslips as ZIP for employee ${employeeNumber} (${fromStr} to ${toStr}).`,
    metadata: {
      count: slips.length,
      from: fromStr,
      to: toStr,
      membershipId,
    },
  });

  await streamPayslipsZip({
    res,
    zipFileName,
    slips,
  });
};

router.get("/:membershipId/payslips/bulk-download", ...exportPerm, handleEmployeeBulkDownload);
router.post("/:membershipId/payslips/bulk-download", ...exportPerm, handleEmployeeBulkDownload);

export default router;
