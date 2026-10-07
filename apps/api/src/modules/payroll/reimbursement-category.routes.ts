import { Router } from "express";
import { z } from "zod";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import { normalizeNameKey } from "../../lib/names.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { decimalToNumber } from "./payroll.helpers.js";
import {
  CATEGORY_STATUSES,
  EXCESS_POLICIES,
  LIMIT_TYPES,
  categoryDeleteDecision,
  readPositivePolicyLimit,
} from "./reimbursement-policy.js";
import { serializeReimbursementCategory } from "./serialize-reimbursement.js";

const router = Router();
const read = [
  requireAuth,
  requireAnyPermission(
    "reimbursement.categories.manage",
    "reimbursement.claims.review",
    "reimbursement.reports.view",
    "reimbursement.self.view",
    "reimbursement.self.submit",
  ),
] as const;
const manage = [requireAuth, requirePermission("reimbursement.categories.manage")] as const;

const categorySchema = z.object({
  name: z.string().trim().min(1).max(120),
  policyLimit: z.number().finite().optional().nullable(),
  limitType: z.enum(LIMIT_TYPES).optional(),
  excessPolicy: z.enum(EXCESS_POLICIES).optional(),
  receiptRequired: z.boolean().optional(),
  taxable: z.boolean().optional(),
  status: z.enum(CATEGORY_STATUSES).optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  description: z.string().trim().max(500).optional().nullable(),
});

const paramId = (value: string | string[] | undefined) => String(value ?? "");

router.get("/", ...read, async (req: AuthedRequest, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const rows = await prisma.reimbursementCategory.findMany({
    where: {
      entityId: req.organizationId!,
      ...(status ? { status } : {}),
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });
  res.json({ success: true, data: rows.map(serializeReimbursementCategory) });
});

router.get("/settings", ...manage, async (req: AuthedRequest, res) => {
  const row = await prisma.reimbursementSettings.findUnique({
    where: { entityId: req.organizationId! },
  });
  res.json({
    success: true,
    data: {
      financeThreshold: row ? decimalToNumber(row.financeThreshold) : null,
    },
  });
});

router.put("/settings", ...manage, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({ financeThreshold: z.number().positive().nullable() })
    .safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const row = await prisma.reimbursementSettings.upsert({
    where: { entityId: req.organizationId! },
    create: {
      entityId: req.organizationId!,
      financeThreshold: parsed.data.financeThreshold,
    },
    update: { financeThreshold: parsed.data.financeThreshold },
  });
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "reimbursement_settings",
    entityId: row.entityId,
    module: "payroll",
    feature: "reimbursement",
    description: "Updated reimbursement finance threshold.",
  });
  res.json({
    success: true,
    data: { financeThreshold: decimalToNumber(row.financeThreshold) },
  });
});

router.post("/", ...manage, async (req: AuthedRequest, res) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }
  const nameKey = normalizeNameKey(parsed.data.name);
  const existing = await prisma.reimbursementCategory.findFirst({
    where: { entityId: req.organizationId!, nameKey },
  });
  if (existing) {
    res
      .status(409)
      .json({ success: false, code: "category_name_exists", message: "Name already exists." });
    return;
  }

  const policyLimit = readPositivePolicyLimit(parsed.data.policyLimit);
  if (!policyLimit.ok) {
    res.status(400).json({ success: false, message: policyLimit.message });
    return;
  }

  const row = await prisma.reimbursementCategory.create({
    data: {
      entityId: req.organizationId!,
      name: parsed.data.name,
      nameKey,
      policyLimit: policyLimit.value,
      limitType: parsed.data.limitType ?? "per_claim",
      excessPolicy: parsed.data.excessPolicy ?? "block",
      receiptRequired: parsed.data.receiptRequired ?? true,
      taxable: parsed.data.taxable ?? true,
      status: parsed.data.status ?? "active",
      sortOrder: parsed.data.sortOrder ?? 0,
      description: parsed.data.description ?? null,
    },
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "CREATE",
    entityType: "reimbursement_category",
    entityId: row.id,
    module: "payroll",
    feature: "reimbursement",
    description: `Created reimbursement category ${row.name}.`,
  });

  res.status(201).json({ success: true, data: serializeReimbursementCategory(row) });
});

router.get("/:id", ...read, async (req: AuthedRequest, res) => {
  const row = await prisma.reimbursementCategory.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Category not found." });
    return;
  }
  res.json({ success: true, data: serializeReimbursementCategory(row) });
});

router.put("/:id", ...manage, async (req: AuthedRequest, res) => {
  const existing = await prisma.reimbursementCategory.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Category not found." });
    return;
  }
  const parsed = categorySchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid." });
    return;
  }

  let nameKey = existing.nameKey;
  let name = existing.name;
  if (parsed.data.name !== undefined) {
    name = parsed.data.name;
    nameKey = normalizeNameKey(name);
    const clash = await prisma.reimbursementCategory.findFirst({
      where: {
        entityId: req.organizationId!,
        nameKey,
        NOT: { id: existing.id },
      },
    });
    if (clash) {
      res
        .status(409)
        .json({ success: false, code: "category_name_exists", message: "Name already exists." });
      return;
    }
  }

  let policyLimit: number | undefined;
  if (parsed.data.policyLimit !== undefined) {
    const checked = readPositivePolicyLimit(parsed.data.policyLimit);
    if (!checked.ok) {
      res.status(400).json({ success: false, message: checked.message });
      return;
    }
    policyLimit = checked.value;
  }

  const row = await prisma.reimbursementCategory.update({
    where: { id: existing.id },
    data: {
      name,
      nameKey,
      ...(policyLimit !== undefined ? { policyLimit } : {}),
      ...(parsed.data.limitType !== undefined ? { limitType: parsed.data.limitType } : {}),
      ...(parsed.data.excessPolicy !== undefined ? { excessPolicy: parsed.data.excessPolicy } : {}),
      ...(parsed.data.receiptRequired !== undefined
        ? { receiptRequired: parsed.data.receiptRequired }
        : {}),
      ...(parsed.data.taxable !== undefined ? { taxable: parsed.data.taxable } : {}),
      ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
      ...(parsed.data.sortOrder !== undefined ? { sortOrder: parsed.data.sortOrder } : {}),
      ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
    },
  });

  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "UPDATE",
    entityType: "reimbursement_category",
    entityId: row.id,
    module: "payroll",
    feature: "reimbursement",
    description: `Updated reimbursement category ${row.name}.`,
  });

  res.json({ success: true, data: serializeReimbursementCategory(row) });
});

router.delete("/:id", ...manage, async (req: AuthedRequest, res) => {
  const existing = await prisma.reimbursementCategory.findFirst({
    where: { id: paramId(req.params.id), entityId: req.organizationId! },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Category not found." });
    return;
  }

  const claimCount = await prisma.reimbursementClaim.count({
    where: { categoryId: existing.id, entityId: req.organizationId! },
  });
  const decision = categoryDeleteDecision(claimCount);
  if (!decision.ok) {
    res.status(409).json({
      success: false,
      code: decision.code,
      message: decision.message,
    });
    return;
  }

  await prisma.reimbursementCategory.delete({ where: { id: existing.id } });
  await writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user!),
    action: "DELETE",
    entityType: "reimbursement_category",
    entityId: existing.id,
    module: "payroll",
    feature: "reimbursement",
    description: `Deleted reimbursement category ${existing.name}.`,
  });
  res.json({ success: true });
});

export default router;
