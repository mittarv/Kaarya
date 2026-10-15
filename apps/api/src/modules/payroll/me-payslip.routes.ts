import { Router, type Response } from "express";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { loadPayslipDetail, sendPayslipPdf } from "./payslip-read.js";
import { serializePayslipSummary } from "./serialize-payslip.js";
import { periodLabel } from "./payroll-run.rules.js";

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

/** Employees only ever see payslips payroll has published. */
router.get("/", ...self, async (req: AuthedRequest, res) => {
  if (!requireMembership(req, res)) return;
  const rows = await prisma.payslip.findMany({
    where: { entityId: req.organizationId!, membershipId: req.membershipId!, status: "published" },
    include: { run: { select: { periodYear: true, periodMonth: true } } },
    orderBy: [{ run: { periodYear: "desc" } }, { run: { periodMonth: "desc" } }],
  });
  const years = [...new Set(rows.map((row) => row.run.periodYear))].sort((a, b) => b - a);
  const requested = Number(req.query.year);
  const year =
    Number.isInteger(requested) && years.includes(requested) ? requested : (years[0] ?? null);
  res.json({
    success: true,
    data: {
      years,
      year,
      payslips: rows
        .filter((row) => year === null || row.run.periodYear === year)
        .map((row) => ({
          ...serializePayslipSummary(row),
          notes: [],
          skipReason: null,
          period: {
            year: row.run.periodYear,
            month: row.run.periodMonth,
            label: periodLabel(row.run.periodYear, row.run.periodMonth),
          },
        })),
    },
  });
});

/** Reviewer notes and adjustment notes are written for payroll, not the employee. */
const ownPublished = async (req: AuthedRequest) => {
  const slip = await loadPayslipDetail(
    { id: paramId(req.params.id), membershipId: req.membershipId!, status: "published" },
    { organizationId: req.organizationId!, self: true, reveal: false },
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
