import { Router, type Response } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requireAnyPermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { fileSafe, streamPayslipsZip } from "./payslip-bulk-download.js";
import { loadPayslipDetails } from "./payslip-read.js";
import { serializePayslipSummary } from "./serialize-payslip.js";
import { periodLabel } from "./payroll-run.rules.js";
import {
  importedPayslipZipFiles,
  loadImportedPayslips,
  mergePayslips,
  sendImportedPayslipPdf,
  withoutReplacedPayslips,
} from "./imported-payslip.js";

const router = Router();
const payrollOn = requireModuleEnabled("payroll");
const view = [
  requireAuth,
  requireAnyPermission("payroll.view", "payroll.export", "payroll.edit", "payroll.create"),
  payrollOn,
] as const;
const exportPerm = [
  requireAuth,
  requireAnyPermission("payroll.view", "payroll.export", "payroll.edit", "payroll.create"),
  payrollOn,
] as const;

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const parseYearMonthValue = (raw: string): number | null => {
  const match = /^(\d{4})-(\d{1,2})$/.exec(raw.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  return year * 12 + month;
};

const loadOrgMembership = async (organizationId: string, membershipId: string) =>
  prisma.membership.findFirst({
    where: { id: membershipId, organizationId },
    select: { id: true },
  });

/** Original payslip file from a previous payroll system. */
router.get("/:membershipId/imported-payslips/:id/pdf", ...view, async (req: AuthedRequest, res) => {
  const membershipId = paramId(req.params.membershipId);
  const membership = await loadOrgMembership(req.organizationId!, membershipId);
  if (!membership) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  const row = await prisma.importedPayslip.findFirst({
    where: {
      id: paramId(req.params.id),
      organizationId: req.organizationId!,
      membershipId: membership.id,
    },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Payslip not found." });
    return;
  }
  await sendImportedPayslipPdf(res, row, req.query.inline === "1");
});

/** List employee payslips for admin/finance (finalized, published and uploaded). */
router.get("/:membershipId/payslips", ...view, async (req: AuthedRequest, res) => {
  const membershipId = paramId(req.params.membershipId);
  const fromRaw = typeof req.query.from === "string" ? req.query.from.trim() : "";
  const toRaw = typeof req.query.to === "string" ? req.query.to.trim() : "";
  const fromVal = fromRaw ? parseYearMonthValue(fromRaw) : null;
  const toVal = toRaw ? parseYearMonthValue(toRaw) : null;
  if ((fromRaw && fromVal === null) || (toRaw && toVal === null)) {
    res.status(400).json({
      success: false,
      message: "Invalid period format. Please use YYYY-MM (e.g. 2026-01).",
    });
    return;
  }
  if (fromVal !== null && toVal !== null && fromVal > toVal) {
    res.status(400).json({
      success: false,
      message: "'From' period cannot be later than 'To' period.",
    });
    return;
  }

  const rows = await prisma.payslip.findMany({
    where: {
      entityId: req.organizationId!,
      membershipId,
      status: { in: ["finalized", "published"] },
    },
    include: { run: { select: { periodYear: true, periodMonth: true } } },
    orderBy: [{ run: { periodYear: "desc" } }, { run: { periodMonth: "desc" } }],
  });

  const imported = await loadImportedPayslips(req.organizationId!, membershipId);
  const payslips = mergePayslips(
    withoutReplacedPayslips(rows, imported).map((row) => ({
      ...serializePayslipSummary(row),
      period: {
        year: row.run.periodYear,
        month: row.run.periodMonth,
        label: periodLabel(row.run.periodYear, row.run.periodMonth),
      },
    })),
    imported,
  );
  const years = [...new Set(payslips.map((row) => row.period.year))];

  res.json({
    success: true,
    data: {
      years,
      payslips: payslips.filter((row) => {
        const val = row.period.year * 12 + row.period.month;
        return (fromVal === null || val >= fromVal) && (toVal === null || val <= toVal);
      }),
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

  const fromVal = parseYearMonthValue(fromStr);
  const toVal = parseYearMonthValue(toStr);
  if (fromVal === null || toVal === null) {
    res.status(400).json({
      success: false,
      message: "Invalid period format. Please use YYYY-MM (e.g. 2026-01).",
    });
    return;
  }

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
    include: { run: { select: { periodYear: true, periodMonth: true } } },
    orderBy: [{ run: { periodYear: "desc" } }, { run: { periodMonth: "desc" } }],
  });

  const inRange = (year: number, month: number) => {
    const val = year * 12 + month;
    return val >= fromVal && val <= toVal;
  };
  const imported = (await loadImportedPayslips(req.organizationId!, membershipId)).filter((row) =>
    inRange(row.periodYear, row.periodMonth),
  );
  const matchingRows = withoutReplacedPayslips(candidateRows, imported).filter((row) =>
    inRange(row.run.periodYear, row.run.periodMonth),
  );
  const count = matchingRows.length + imported.length;

  if (count === 0) {
    res.status(404).json({
      success: false,
      message: `No payslips found for this employee between ${fromStr} and ${toStr}.`,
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

  const membership = await prisma.membership.findFirst({
    where: { id: membershipId, organizationId: req.organizationId! },
    select: { employeeNumber: true },
  });
  const employeeNumber = membership?.employeeNumber || membershipId;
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
    description: `Downloaded ${count} payslips as ZIP for employee ${employeeNumber} (${fromStr} to ${toStr}).`,
    metadata: {
      count,
      from: fromStr,
      to: toStr,
      membershipId,
    },
  });

  await streamPayslipsZip({
    res,
    zipFileName,
    slips,
    files: importedPayslipZipFiles(imported),
  });
};

router.get("/:membershipId/payslips/bulk-download", ...exportPerm, handleEmployeeBulkDownload);
router.post("/:membershipId/payslips/bulk-download", ...exportPerm, handleEmployeeBulkDownload);

export default router;
