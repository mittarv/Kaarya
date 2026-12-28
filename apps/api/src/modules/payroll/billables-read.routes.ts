import { Router, type Response } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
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

async function reimbursementConnection(organizationId: string) {
  const settings = await prisma.reimbursementSettings.findUnique({
    where: { entityId: organizationId },
    select: { source: true },
  });
  if (settings?.source !== "billables") return null;
  const select = { organizationId: true, lastSync: true, failures: true };
  const legacy = await prisma.billablesConnection.findFirst({
    where: { organizationId, legacyEntityId: organizationId },
    select,
  });
  if (legacy) return legacy;
  const instance = await prisma.instance.findUnique({
    where: { singleton: 1 },
    select: { id: true },
  });
  if (instance) {
    const shared = await prisma.billablesConnection.findUnique({
      where: { organizationId: instance.id },
      select,
    });
    if (shared) return shared;
  }
  return null;
}

router.get(
  "/status",
  requireAnyPermission(
    ...ops,
    "reimbursement.categories.manage",
    "reimbursement.self.view",
    "reimbursement.self.submit",
  ),
  async (req: AuthedRequest, res) => {
    const row = await reimbursementConnection(req.organizationId!);
    const settings = await prisma.reimbursementSettings.findUnique({
      where: { entityId: req.organizationId! },
      select: { source: true },
    });
    res.json({
      connected: Boolean(row),
      selected: settings?.source === "billables",
      lastSync: row?.lastSync ?? null,
      syncFailed: Boolean(row?.failures),
      claimUrl: row ? (env.BILLABLES_WEB_URL ?? null) : null,
    });
  },
);

async function financeEmails(req: AuthedRequest) {
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) throw forbidden();
  const organizationId = req.organizationId!;
  const filters: Prisma.MembershipWhereInput[] = [];
  let unrestricted = false;
  for (const permission of ops) {
    if (!req.permissions?.includes(permission)) continue;
    const scope = await resolvePermissionScope(organizationId, viewer, permission);
    const filter = await directoryScopeFilter(organizationId, scope, viewer);
    if (!filter) {
      unrestricted = true;
      break;
    }
    filters.push(filter);
  }
  const members = await prisma.membership.findMany({
    where: { organizationId, isEmployed: true, ...(unrestricted ? {} : { OR: filters }) },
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
  category: z.string().nullable().optional(),
});

async function list(req: AuthedRequest, res: Response, emails: string[], finance = false) {
  const organizationId = req.organizationId!;
  const { page, size, q, status, from, to } = z
    .object({
      q: z.string().trim().max(100).optional(),
      status: z.string().trim().max(80).optional(),
      from: z.iso.date().optional(),
      to: z.iso.date().optional(),
      page: z.coerce.number().int().min(1).max(10000000),
      size: z.coerce.number().int().min(1).max(1000),
    })
    .parse(req.query);
  const connection = await reimbursementConnection(organizationId);
  if (!connection) {
    res.set("Cache-Control", "private, no-store").json({ total: 0, page: 1, claims: [] });
    return;
  }
  const matchingMembers =
    finance && q
      ? await prisma.membership.findMany({
          where: {
            organizationId,
            OR: [
              { employeeNumber: { contains: q } },
              {
                user: {
                  AND: q.split(/\s+/).map((part) => ({
                    OR: [{ firstName: { contains: part } }, { lastName: { contains: part } }],
                  })),
                },
              },
            ],
          },
          select: { user: { select: { email: true } } },
        })
      : [];
  const where = {
    organizationId: connection.organizationId,
    employeeEmail: { in: emails },
    ...(from || to ? { expenseDate: { gte: from, lte: to } } : {}),
    AND: [
      ...(status
        ? [{ details: { path: "$.status", equals: status, mode: "insensitive" as const } }]
        : []),
      ...(q
        ? [
            {
              OR: [
                { externalId: { contains: q } },
                ...["title", "description"].map((field) => ({
                  details: {
                    path: "$." + field,
                    string_contains: q,
                    mode: "insensitive" as const,
                  },
                })),
                {
                  employeeEmail: {
                    in: matchingMembers.map(({ user }) => user.email.trim().toLowerCase()),
                  },
                },
              ],
            },
          ]
        : []),
    ],
  };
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
  const claimEmails = result.claims.flatMap(({ employeeEmail }) =>
    employeeEmail ? [employeeEmail.trim().toLowerCase()] : [],
  );
  const members =
    finance && claimEmails.length
      ? await prisma.membership.findMany({
          where: { organizationId, isEmployed: true, user: { email: { in: claimEmails } } },
          select: {
            employeeNumber: true,
            user: { select: { email: true, firstName: true, lastName: true } },
          },
        })
      : [];
  const employees = new Map(
    members.map(({ employeeNumber, user }) => [
      user.email.trim().toLowerCase(),
      { employeeNumber, name: [user.firstName, user.lastName].filter(Boolean).join(" ") },
    ]),
  );
  const claims = result.claims.map(({ employeeEmail, ...claim }) => ({
    ...claim,
    ...(finance
      ? {
          employee: employees.get(employeeEmail?.trim().toLowerCase() ?? "") ?? null,
        }
      : {}),
  }));
  res.set("Cache-Control", "private, no-store").json({ ...result, claims });
}

router.get("/me", requirePermission("reimbursement.self.view"), async (req: AuthedRequest, res) => {
  const employee = req.membershipId
    ? await prisma.membership.findFirst({
        where: { organizationId: req.organizationId!, id: req.membershipId, isEmployed: true },
        select: { id: true },
      })
    : null;
  await list(req, res, employee ? [req.user!.email.trim().toLowerCase()] : []);
});
router.get("/finance", requireAnyPermission(...ops), async (req: AuthedRequest, res) => {
  await list(req, res, await financeEmails(req), true);
});
export default router;
