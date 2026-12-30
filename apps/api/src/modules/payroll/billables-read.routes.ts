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
import { decryptSecret } from "../../lib/crypto.js";
import { BillablesClient, BillablesHttpError } from "./billables-client.js";
import { loadBillablesPayments } from "./billables-payroll.js";
import { conflict, forbidden, HttpError, notFound } from "../../lib/errors.js";

const router = Router();
router.use(requireModuleEnabled("reimbursements"));
const ops = [
  "reimbursement.claims.review",
  "reimbursement.claims.finance_approve",
  "reimbursement.disbursement.manage",
  "reimbursement.reports.view",
] as const;

const actionOps = ["reimbursement.claims.review", "reimbursement.claims.finance_approve"] as const;
const client = new BillablesClient("");

async function reimbursementConnection(organizationId: string, includeCredential = false) {
  const settings = await prisma.reimbursementSettings.findUnique({
    where: { entityId: organizationId },
    select: { source: true },
  });
  if (settings?.source !== "billables") return null;
  const select = {
    organizationId: true,
    providerOrgId: true,
    lastSync: true,
    failures: true,
    clientId: includeCredential,
    apiKeyCipher: includeCredential,
  };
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

async function financeEmails(
  req: AuthedRequest,
  permissions: readonly (typeof ops)[number][] = ops,
) {
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) throw forbidden();
  const organizationId = req.organizationId!;
  const filters: Prisma.MembershipWhereInput[] = [];
  let unrestricted = false;
  for (const permission of permissions) {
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
      ...(status ? [{ details: { path: "$.status", equals: status } }] : []),
      ...(q
        ? [
            {
              OR: [
                { externalId: { contains: q } },
                ...["title", "description"].map((field) => ({
                  details: {
                    path: "$." + field,
                    string_contains: q,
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
  const payoutKey = (id: string) => `${connection.providerOrgId}:${id}`;
  const payments = finance
    ? new Map<string, { amount: number; currency: string; period: string }>()
    : await loadBillablesPayments(
        prisma,
        organizationId,
        req.membershipId!,
        result.claims.map((claim) => payoutKey(claim.id)),
      );
  const claims = result.claims.map(({ employeeEmail, ...claim }) => ({
    ...claim,
    ...(finance
      ? {
          employee: employees.get(employeeEmail?.trim().toLowerCase() ?? "") ?? null,
        }
      : { paid: payments.get(payoutKey(claim.id)) ?? null }),
  }));
  res.set("Cache-Control", "private, no-store").json({ ...result, claims });
}

async function employeeEmail(req: AuthedRequest) {
  if (!req.membershipId) throw forbidden("An employee account is required.");
  const member = await prisma.membership.findFirst({
    where: {
      id: req.membershipId,
      userId: req.user!.id,
      organizationId: req.organizationId!,
      isEmployed: true,
    },
    select: { user: { select: { email: true, emailVerified: true } } },
  });
  if (!member?.user.emailVerified) throw forbidden("Verify your work email to use Billables.");
  return member.user.email.trim().toLowerCase();
}

const claimId = z.uuid();
const receiptId = z.string().regex(/^[\w-]{1,128}$/);
const storageUrl = z.url({ protocol: /^https$/ }).refine((url) => {
  const parsed = new URL(url);
  return !parsed.username && !parsed.password;
});
const action = z.enum(["approve", "reject"]);
const detailResponse = z.object({
  id: claimId,
  status: z.string(),
  stage: z.string().nullable(),
  actions: z.array(z.string()).default([]),
  attachments: z
    .array(
      z.object({
        id: receiptId,
        filename: z.string(),
        mimetype: z.string(),
        size: z.number().nonnegative(),
        downloadable: z.boolean(),
      }),
    )
    .default([]),
});
const financeView = z.object({ finance: z.enum(["true", "false"]).optional() });

async function withBillables<T extends z.ZodType>(
  req: AuthedRequest,
  res: Response,
  response: T,
  path: string,
  options: {
    finance?: boolean;
    id?: string;
    review?: boolean;
    body?: object;
    key?: string;
    serialize?: (data: z.infer<T>, canReview: boolean) => unknown;
  } = {},
) {
  const email = await employeeEmail(req);
  const connection = await reimbursementConnection(req.organizationId!, true);
  if (!connection?.apiKeyCipher || !connection.clientId) throw conflict("Connect Billables first.");
  let canReview = false;
  if (options.id) {
    const emails = options.finance
      ? await financeEmails(req, options.review ? actionOps : ops)
      : [email];
    const claim = await prisma.billablesClaim.findFirst({
      where: {
        organizationId: connection.organizationId,
        externalId: options.id,
        employeeEmail: { in: emails },
      },
      select: { employeeEmail: true },
    });
    if (!claim) throw notFound("Reimbursement not found.");
    if (
      options.serialize &&
      options.finance &&
      actionOps.some((permission) => req.permissions?.includes(permission))
    ) {
      canReview = (await financeEmails(req, actionOps)).includes(claim.employeeEmail ?? "");
    }
  }
  try {
    const result = await client.reimbursements(
      { apiKey: decryptSecret(connection.apiKeyCipher), clientId: connection.clientId },
      email,
      path,
      response,
      options.body ? { body: options.body, idempotencyKey: options.key } : undefined,
    );
    res
      .set("Cache-Control", "private, no-store")
      .json(options.serialize ? options.serialize(result, canReview) : result);
  } catch (error) {
    if (error instanceof BillablesHttpError) {
      const messages: Record<number, string> = {
        400: "Billables could not accept these details. Check the project, amount, and receipt.",
        401: "Billables could not verify the connection. Ask an administrator to check it.",
        403: "Billables did not grant this action for your work account.",
        404: "Billables could not find this claim or receipt.",
        409: "Billables reported a conflict. Refresh the claim or check the receipt upload.",
        422: "Billables could not process this claim. Check its currency conversion details.",
        429: "Billables is busy. Try again shortly.",
      };
      const message = messages[error.status];
      if (message)
        throw new HttpError(
          error.status === 401 ? 502 : error.status,
          "BILLABLES_REQUEST_FAILED",
          message,
        );
    }
    throw new HttpError(
      502,
      "BILLABLES_UNAVAILABLE",
      "Billables is temporarily unavailable. Try again.",
    );
  }
}

router.get("/projects", requirePermission("reimbursement.self.submit"), async (req, res) => {
  await withBillables(
    req,
    res,
    z.object({
      projects: z.array(z.object({ id: z.uuid(), name: z.string(), canUpload: z.boolean() })),
    }),
    "projects",
  );
});

router.post("/uploads", requirePermission("reimbursement.self.submit"), async (req, res) => {
  const body = z
    .strictObject({
      projectId: z.uuid(),
      filename: z
        .string()
        .trim()
        .min(1)
        .max(255)
        .refine(
          (name) =>
            !name.includes("/") &&
            !name.includes("\\") &&
            [...name].every(
              (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127,
            ),
        ),
      mimetype: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp"]),
      size: z
        .number()
        .int()
        .positive()
        .max(10 * 1024 * 1024),
    })
    .parse(req.body);
  await withBillables(
    req,
    res,
    z.object({
      uploadId: z.uuid(),
      url: storageUrl,
      headers: z
        .record(z.string(), z.string())
        .refine((headers) =>
          Object.keys(headers).every((name) =>
            /^(content-type|content-length|x-goog-if-generation-match)$/i.test(name),
          ),
        ),
      expiresIn: z.number(),
    }),
    "uploads",
    { body },
  );
});

router.post("/claims", requirePermission("reimbursement.self.submit"), async (req, res) => {
  const key = z.uuid().parse(req.get("Idempotency-Key"));
  const body = z
    .strictObject({
      projectId: z.uuid(),
      title: z.string().trim().min(1).max(160),
      description: z.string().trim().min(1).max(1000),
      expenseDate: z.iso.date(),
      amount: z.number().positive().max(1e12),
      currency: z.string().regex(/^[A-Z]{3}$/),
      uploadIds: z.array(z.uuid()).max(10),
    })
    .parse(req.body);
  await withBillables(req, res, z.object({ id: claimId, status: z.string() }), "claims", {
    body,
    key,
  });
});

const claimViewer = requireAnyPermission("reimbursement.self.view", ...ops);
router.get("/claims/:id", claimViewer, async (req: AuthedRequest, res) => {
  const id = claimId.parse(req.params.id);
  const finance = financeView.parse(req.query).finance === "true";
  if (!finance && !req.permissions?.includes("reimbursement.self.view")) throw forbidden();
  await withBillables(req, res, detailResponse, "claims/" + id, {
    id,
    finance,
    serialize: (result, canReview) => ({
      ...result,
      canReview,
      actions: canReview ? result.actions.filter((value) => action.safeParse(value).success) : [],
    }),
  });
});

router.get(
  "/claims/:id/attachments/:attachmentId/download",
  claimViewer,
  async (req: AuthedRequest, res) => {
    const id = claimId.parse(req.params.id);
    const attachmentId = receiptId.parse(req.params.attachmentId);
    const finance = financeView.parse(req.query).finance === "true";
    if (!finance && !req.permissions?.includes("reimbursement.self.view")) throw forbidden();
    await withBillables(
      req,
      res,
      z.object({ url: storageUrl, expiresIn: z.number() }),
      `claims/${id}/attachments/${attachmentId}/download`,
      { id, finance },
    );
  },
);

router.post("/claims/:id/actions", requireAnyPermission(...actionOps), async (req, res) => {
  const id = claimId.parse(req.params.id);
  const body = z
    .strictObject({
      action,
      expectedStage: z.literal("Finance"),
      comment: z.string().trim().min(1).max(1000).optional(),
    })
    .refine((input) => input.action !== "reject" || Boolean(input.comment), {
      message: "Enter a reason for rejecting this claim.",
    })
    .parse(req.body);
  await withBillables(
    req,
    res,
    z.object({ id: claimId, status: z.string() }),
    `claims/${id}/actions`,
    { id, finance: true, review: true, body },
  );
});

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
