import { Router, type Response } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import {
  directoryScopeFilter,
  loadDirectoryViewer,
  resolvePermissionScope,
} from "../../lib/employee-access.js";
import {
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { forbidden } from "../../lib/errors.js";

const router = Router();
router.use(requireModuleEnabled("reimbursements"));
const ops = [
  "reimbursement.claims.review",
  "reimbursement.claims.finance_approve",
  "reimbursement.disbursement.manage",
  "reimbursement.reports.view",
] as const;

router.get(
  "/status",
  requireAnyPermission(
    ...ops,
    "reimbursement.categories.manage",
    "reimbursement.self.view",
    "reimbursement.self.submit",
  ),
  async (req: AuthedRequest, res) => {
    const row = await prisma.billablesConnection.findUnique({
      where: { organizationId: req.organizationId! },
      select: { lastSync: true, failures: true },
    });
    res.json({
      connected: Boolean(row),
      lastSync: row?.lastSync ?? null,
      syncFailed: Boolean(row?.failures),
    });
  },
);

async function financeEmails(req: AuthedRequest) {
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) throw forbidden();
  const organizationId = req.organizationId!;
  const filters = [];
  for (const permission of ops) {
    if (!req.permissions?.includes(permission)) continue;
    const scope = await resolvePermissionScope(organizationId, viewer, permission);
    const filter = await directoryScopeFilter(organizationId, scope, viewer);
    if (!filter) return null;
    filters.push(filter);
  }
  const members = await prisma.membership.findMany({
    where: { organizationId, OR: filters },
    select: { user: { select: { email: true } } },
  });
  return members.map((member) => member.user.email.trim().toLowerCase());
}

const claimView = z.object({
  id: z.uuid(),
  employeeEmail: z.string().nullable(),
  title: z.string(),
  expenseDate: z.iso.date(),
  currency: z.string(),
  amount: z.number(),
  status: z.string(),
  description: z.string().nullable(),
});

async function list(req: AuthedRequest, res: Response, emails: string[] | null) {
  const organizationId = req.organizationId!;
  const { page, size } = z
    .object({
      page: z.coerce.number().int().min(1).max(10000000),
      size: z.coerce.number().int().min(1).max(1000),
    })
    .parse(req.query);
  const where = { organizationId, ...(emails ? { employeeEmail: { in: emails } } : {}) };
  const result = await prisma.$transaction(async (tx) => {
    const total = await tx.billablesClaim.count({ where });
    const current = Math.min(page, Math.max(1, Math.ceil(total / size)));
    const rows = await tx.billablesClaim.findMany({
      where,
      orderBy: [{ expenseDate: "desc" }, { externalId: "asc" }],
      skip: (current - 1) * size,
      take: size,
      select: { details: true },
    });
    return { total, page: current, claims: rows.map((row) => claimView.parse(row.details)) };
  });
  res.set("Cache-Control", "private, no-store").json(result);
}

router.get("/me", requirePermission("reimbursement.self.view"), async (req: AuthedRequest, res) => {
  await list(req, res, req.membershipId ? [req.user!.email.trim().toLowerCase()] : []);
});
router.get("/finance", requireAnyPermission(...ops), async (req: AuthedRequest, res) => {
  await list(req, res, await financeEmails(req));
});
export default router;
