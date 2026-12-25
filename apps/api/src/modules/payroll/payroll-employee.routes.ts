import { Router, type Response } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requireAnyPermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { fileSafe, streamPayslipsZip } from "./payslip-bulk-download.js";
import { loadPayslipDetails } from "./payslip-read.js";
import { serializePayslipSummary } from "./serialize-payslip.js";
import { periodLabel } from "./payroll-run.rules.js";
import { sendImportedPayslipPdf, serializeImportedPayslip } from "./imported-payslip.js";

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

/** Original payslip files imported from a previous payroll system. */
router.get("/:membershipId/imported-payslips", ...view, async (req: AuthedRequest, res) => {
  const membershipId = paramId(req.params.membershipId);
  const membership = await loadOrgMembership(req.organizationId!, membershipId);
  if (!membership) {
    res.status(404).json({ success: false, message: "Employee not found." });
    return;
  }
  const rows = await prisma.importedPayslip.findMany({
    where: { organizationId: req.organizationId!, membershipId: membership.id },
    orderBy: [{ periodYear: "desc" }, { periodMonth: "desc" }],
  });
  res.json({
    success: true,
    data: { payslips: rows.map(serializeImportedPayslip) },
  });
});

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

/** List employee payslips for admin/finance (finalized and published). */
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

  const years = [...new Set(rows.map((row) => row.run.periodYear))].sort((a, b) => b - a);
  const filteredRows =
    fromVal === null && toVal === null
      ? rows
      : rows.filter((row) => {
          const val = row.run.periodYear * 12 + row.run.periodMonth;
          if (fromVal !== null && val < fromVal) return false;
          if (toVal !== null && val > toVal) return false;
          return true;
        });

  res.json({
    success: true,
    data: {
      years,
      payslips: filteredRows.map((row) => ({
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
