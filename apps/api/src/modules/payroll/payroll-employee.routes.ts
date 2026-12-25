import { Router, type Response } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { fromEntityName, loadEarlierEmployment } from "../../lib/employment-history.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requireAnyPermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { fileSafe, streamPayslipsZip } from "./payslip-bulk-download.js";
import {
  loadPayslipDetail,
  loadPayslipDetails,
  personPayslips,
  sendPayslipPdf,
} from "./payslip-read.js";
import { auditPayslipRead } from "./payroll-run.routes.js";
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

  const earlier = await loadEarlierEmployment(prisma, req.organizationId!, membershipId);
  const rows = await prisma.payslip.findMany({
    where: {
      ...personPayslips(req.organizationId!, membershipId, earlier),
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
        fromEntity: fromEntityName(earlier, row.entityId),
        period: {
          year: row.run.periodYear,
          month: row.run.periodMonth,
          label: periodLabel(row.run.periodYear, row.run.periodMonth),
        },
      })),
    },
  });
});

/** One settled payslip of this person, including one an earlier entity issued. Read only. */
const settledPayslip = async (req: AuthedRequest, res: Response) => {
  const membershipId = paramId(req.params.membershipId);
  const slip = await loadPayslipDetail(
    { id: paramId(req.params.payslipId), status: { in: ["finalized", "published"] } },
    {
      organizationId: req.organizationId!,
      self: false,
      reveal: Boolean(req.permissions?.includes("people.reveal_sensitive")),
      membershipRole: req.membershipRole,
      platformEntityAccess: req.platformEntityAccessActive,
      person: {
        membershipId,
        earlier: await loadEarlierEmployment(prisma, req.organizationId!, membershipId),
      },
    },
  );
  if (!slip) {
    res.status(404).json({ success: false, message: "Payslip not found." });
    return null;
  }
  // The member here, not the one in the earlier entity, is the subject of this entity's log.
  await auditPayslipRead(req, { id: slip.id, membershipId });
  return slip;
};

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

  const earlier = await loadEarlierEmployment(prisma, req.organizationId!, membershipId);
  const candidateRows = await prisma.payslip.findMany({
    where: {
      ...personPayslips(req.organizationId!, membershipId, earlier),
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
    { id: { in: matchingIds } },
    {
      organizationId: req.organizationId!,
      self: false,
      reveal: Boolean(req.permissions?.includes("people.reveal_sensitive")),
      membershipRole: req.membershipRole,
      platformEntityAccess: req.platformEntityAccessActive,
      person: { membershipId, earlier },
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

router.get("/:membershipId/payslips/:payslipId", ...view, async (req: AuthedRequest, res) => {
  const slip = await settledPayslip(req, res);
  if (slip) res.json({ success: true, data: slip });
});

router.get("/:membershipId/payslips/:payslipId/pdf", ...view, async (req: AuthedRequest, res) => {
  const slip = await settledPayslip(req, res);
  if (slip) await sendPayslipPdf(res, slip);
});

export default router;
