import { Router, type Response } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { fromEntityName, loadEarlierEmployment } from "../../lib/employment-history.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { streamPayslipsZip } from "./payslip-bulk-download.js";
import {
  loadPayslipDetail,
  loadPayslipDetails,
  personPayslips,
  sendPayslipPdf,
} from "./payslip-read.js";
import { serializePayslipSummary } from "./serialize-payslip.js";
import { periodLabel } from "./payroll-run.rules.js";
import {
  importedPayslipZipFiles,
  importedPayslipScope,
  loadImportedPayslips,
  mergePayslips,
  sendImportedPayslipPdf,
  withoutReplacedPayslips,
} from "./imported-payslip.js";

const router = Router();
const self = [
  requireAuth,
  requirePermission("payslip.self.view"),
  requireModuleEnabled("payroll"),
] as const;

const paramId = (value: string | string[] | undefined) => String(value ?? "");

const requireMembership = (req: AuthedRequest, res: Response) => {
  if (req.membershipId) return true;
  res.status(403).json({ success: false, message: "No membership in this organization." });
  return false;
};

/** Parse year or custom range from query parameters. */
const parsePeriodFilter = (
  query: Record<string, unknown>,
):
  | { type: "year"; year: number; label: string; zipFileName: string }
  | { type: "range"; fromVal: number; toVal: number; label: string; zipFileName: string }
  | { error: string } => {
  const fromStr = typeof query.from === "string" ? query.from.trim() : "";
  const toStr = typeof query.to === "string" ? query.to.trim() : "";
  if (fromStr && toStr) {
    const fromMatch = /^(\d{4})-(\d{1,2})$/.exec(fromStr);
    const toMatch = /^(\d{4})-(\d{1,2})$/.exec(toStr);
    if (!fromMatch || !toMatch) {
      return { error: "Invalid date range format. Use YYYY-MM (e.g. 2026-01)." };
    }
    const fromY = Number(fromMatch[1]);
    const fromM = Number(fromMatch[2]);
    const toY = Number(toMatch[1]);
    const toM = Number(toMatch[2]);
    const fromVal = fromY * 12 + fromM;
    const toVal = toY * 12 + toM;
    if (fromVal > toVal) {
      return { error: "'From' period cannot be later than 'To' period." };
    }
    const fromMonthStr = `${fromY}-${String(fromM).padStart(2, "0")}`;
    const toMonthStr = `${toY}-${String(toM).padStart(2, "0")}`;
    return {
      type: "range" as const,
      fromVal,
      toVal,
      label: `${fromMonthStr} to ${toMonthStr}`,
      zipFileName: `my_payslips_${fromMonthStr}_to_${toMonthStr}.zip`,
    };
  }

  const requestedYear = Number(query.year);
  if (Number.isInteger(requestedYear) && requestedYear >= 2000 && requestedYear <= 2100) {
    return {
      type: "year" as const,
      year: requestedYear,
      label: String(requestedYear),
      zipFileName: `my_payslips_${requestedYear}.zip`,
    };
  }

  return { error: "Please provide either 'year' or both 'from' and 'to' (YYYY-MM)." };
};

const sanitizeSelfSlip = (slip: ReturnType<typeof serializePayslipSummary> | any) => ({
  ...slip,
  notes: [],
  skipReason: null,
  adjustments: (slip.adjustments || []).map((adjustment: any) => ({ ...adjustment, note: null })),
});

/** Bulk download own payslips by year or custom date range. */
const handleBulkDownload = async (req: AuthedRequest, res: Response) => {
  if (!requireMembership(req, res)) return;
  const filter = parsePeriodFilter(req.query as Record<string, unknown>);
  if ("error" in filter) {
    res.status(400).json({ success: false, message: filter.error });
    return;
  }

  const earlier = await loadEarlierEmployment(prisma, req.organizationId!, req.membershipId!);
  const candidateRows = await prisma.payslip.findMany({
    where: {
      ...personPayslips(req.organizationId!, req.membershipId!, earlier),
      status: "published",
    },
    include: { run: { select: { periodYear: true, periodMonth: true } } },
    orderBy: [{ run: { periodYear: "desc" } }, { run: { periodMonth: "desc" } }],
  });

  const inFilter = (year: number, month: number) => {
    if (filter.type === "year") return year === filter.year;
    const val = year * 12 + month;
    return val >= filter.fromVal && val <= filter.toVal;
  };
  const imported = (
    await loadImportedPayslips(req.organizationId!, req.membershipId!, earlier)
  ).filter((row) => inFilter(row.periodYear, row.periodMonth));
  const matchingRows = withoutReplacedPayslips(candidateRows, imported).filter((row) =>
    inFilter(row.run.periodYear, row.run.periodMonth),
  );
  const count = matchingRows.length + imported.length;

  if (count === 0) {
    res.status(404).json({
      success: false,
      message: `No published payslips found for ${filter.label}.`,
    });
    return;
  }

  const matchingIds = matchingRows.map((r) => r.id);
  const slips = (
    await loadPayslipDetails(
      { id: { in: matchingIds }, status: "published" },
      {
        organizationId: req.organizationId!,
        self: true,
        reveal: false,
        person: { membershipId: req.membershipId!, earlier },
      },
    )
  ).map(sanitizeSelfSlip);

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user?.id ?? null,
    actorName: actorDisplayName(req.user),
    action: "EXPORT",
    module: "payroll",
    feature: "my_payslips",
    entityType: "payslip",
    entityId: req.membershipId!,
    description: `Bulk downloaded ${count} own payslips for ${filter.label}.`,
    metadata: {
      count,
      period: filter.label,
    },
  });

  await streamPayslipsZip({
    res,
    zipFileName: filter.zipFileName,
    slips,
    files: importedPayslipZipFiles(imported),
  });
};

router.get("/bulk-pdf", ...self, handleBulkDownload);
router.get("/bulk-download", ...self, handleBulkDownload);

/** Original file from a previous payroll system. */
router.get("/imported/:id/pdf", ...self, async (req: AuthedRequest, res) => {
  if (!requireMembership(req, res)) return;
  const earlier = await loadEarlierEmployment(prisma, req.organizationId!, req.membershipId!);
  const row = await prisma.importedPayslip.findFirst({
    where: {
      id: paramId(req.params.id),
      ...importedPayslipScope(req.organizationId!, req.membershipId!, earlier),
    },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Payslip not found." });
    return;
  }
  await sendImportedPayslipPdf(res, row, req.query.inline === "1");
});

/** Employees see payslips payroll has published and the ones payroll uploaded for them. */
router.get("/", ...self, async (req: AuthedRequest, res) => {
  if (!requireMembership(req, res)) return;
  const earlier = await loadEarlierEmployment(prisma, req.organizationId!, req.membershipId!);
  const rows = await prisma.payslip.findMany({
    where: {
      ...personPayslips(req.organizationId!, req.membershipId!, earlier),
      status: "published",
    },
    include: { run: { select: { periodYear: true, periodMonth: true } } },
    orderBy: [{ run: { periodYear: "desc" } }, { run: { periodMonth: "desc" } }],
  });
  const imported = await loadImportedPayslips(req.organizationId!, req.membershipId!, earlier);
  const payslips = mergePayslips(
    withoutReplacedPayslips(rows, imported).map((row) => ({
      ...serializePayslipSummary(row),
      fromEntity: fromEntityName(earlier, row.entityId),
      notes: [],
      skipReason: null,
      period: {
        year: row.run.periodYear,
        month: row.run.periodMonth,
        label: periodLabel(row.run.periodYear, row.run.periodMonth),
      },
    })),
    imported,
    earlier,
  );
  const years = [...new Set(payslips.map((row) => row.period.year))];
  const requested = Number(req.query.year);
  const year =
    Number.isInteger(requested) && years.includes(requested) ? requested : (years[0] ?? null);
  res.json({
    success: true,
    data: {
      years,
      year,
      payslips: payslips.filter((row) => year === null || row.period.year === year),
    },
  });
});

/** Reviewer notes and adjustment notes are written for payroll, not the employee. */
const ownPublished = async (req: AuthedRequest) => {
  const slip = await loadPayslipDetail(
    { id: paramId(req.params.id), status: "published" },
    {
      organizationId: req.organizationId!,
      self: true,
      reveal: false,
      person: {
        membershipId: req.membershipId!,
        earlier: await loadEarlierEmployment(prisma, req.organizationId!, req.membershipId!),
      },
    },
  );
  if (!slip) return null;
  return {
    ...slip,
    notes: [],
    skipReason: null,
    adjustments: slip.adjustments.map((adjustment) => ({ ...adjustment, note: null })),
  };
};

router.get("/:id", ...self, async (req: AuthedRequest, res) => {
  if (!requireMembership(req, res)) return;
  const slip = await ownPublished(req);
  if (!slip) {
    res.status(404).json({ success: false, message: "Payslip not found." });
    return;
  }
  res.json({ success: true, data: slip });
});

router.get("/:id/pdf", ...self, async (req: AuthedRequest, res) => {
  if (!requireMembership(req, res)) return;
  const slip = await ownPublished(req);
  if (!slip) {
    res.status(404).json({ success: false, message: "Payslip not found." });
    return;
  }
  await sendPayslipPdf(res, slip);
});

export default router;
