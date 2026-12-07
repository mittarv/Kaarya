import { Router } from "express";
import { loadFieldPolicies } from "../../lib/field-sensitivity.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { promoteDueCompensations } from "./compensation-lifecycle.js";
import { maskCompensationAmounts } from "./compensation-mask.js";
import { COMPENSATION_TIMELINE_STATUSES } from "./payroll.helpers.js";
import { serializeCompensation } from "./serialize-payroll.js";

const router = Router();
const self = [
  requireAuth,
  requirePermission("compensation.self.view"),
  requireModuleEnabled("payroll"),
] as const;

const include = {
  lines: { orderBy: { sortOrder: "asc" as const } },
};

router.get("/", ...self, async (req: AuthedRequest, res) => {
  if (!req.membershipId) {
    res.status(403).json({ success: false, message: "No membership in this organization." });
    return;
  }

  await prisma.$transaction(async (tx) => {
    await promoteDueCompensations(tx, req.organizationId!, req.membershipId!);
  });

  const row = await prisma.employeeCompensation.findFirst({
    where: {
      entityId: req.organizationId!,
      membershipId: req.membershipId,
      status: "current",
    },
    include,
  });

  if (!row) {
    res.json({ success: true, data: null });
    return;
  }

  const policies = await loadFieldPolicies(req.organizationId!);
  res.json({
    success: true,
    data: maskCompensationAmounts(serializeCompensation(row), policies, {
      self: true,
      reveal: false,
    }),
  });
});

router.get("/history", ...self, async (req: AuthedRequest, res) => {
  if (!req.membershipId) {
    res.status(403).json({ success: false, message: "No membership in this organization." });
    return;
  }

  await prisma.$transaction(async (tx) => {
    await promoteDueCompensations(tx, req.organizationId!, req.membershipId!);
  });

  const rows = await prisma.employeeCompensation.findMany({
    where: {
      entityId: req.organizationId!,
      membershipId: req.membershipId,
      status: { in: [...COMPENSATION_TIMELINE_STATUSES] },
    },
    include,
    orderBy: { effectiveFrom: "desc" },
  });

  const policies = await loadFieldPolicies(req.organizationId!);
  res.json({
    success: true,
    data: rows.map((row) =>
      maskCompensationAmounts(serializeCompensation(row), policies, {
        self: true,
        reveal: false,
      }),
    ),
  });
});

export default router;
