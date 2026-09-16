import { Router, type NextFunction, type Response } from "express";
import { actorDisplayName, writeAuditLog } from "../../lib/audit.js";
import {
  countOpenCostCenterAssignments,
  countOpenRevenueCenterAssignments,
} from "../../lib/center-assignments.js";
import { prisma } from "../../lib/prisma.js";
import {
  requireAnyPermission,
  requireAuth,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import {
  centerKeys,
  financialCenterBodySchema,
  FINANCIAL_CENTER_MESSAGES,
  normalizeCenterLabel,
} from "./financial-center.validation.js";
import { serializeCostCenter, serializeRevenueCenter } from "./serialize-financial-center.js";

const runAsync =
  (handler: (req: AuthedRequest, res: Response) => Promise<void>) =>
  (req: AuthedRequest, res: Response, next: NextFunction) => {
    void handler(req, res).catch(next);
  };

const readGuards = [
  requireAuth,
  requireAnyPermission(
    "cost_center.view",
    "cost_center.manage",
    "structure.view",
    "structure.manage",
  ),
] as const;

const manageGuards = [requireAuth, requirePermission("cost_center.manage")] as const;

const revenueReadGuards = [
  requireAuth,
  requireAnyPermission(
    "revenue_center.view",
    "revenue_center.manage",
    "structure.view",
    "structure.manage",
  ),
] as const;

const revenueManageGuards = [requireAuth, requirePermission("revenue_center.manage")] as const;

const ownerInclude = {
  owner: {
    select: {
      id: true,
      user: { select: { firstName: true, lastName: true, email: true } },
    },
  },
} as const;

const parseStatusFilter = (raw: unknown) => {
  if (typeof raw !== "string") return "active" as const;
  const value = raw.trim().toLowerCase();
  if (value === "active" || value === "inactive" || value === "all") return value;
  return "active" as const;
};

const resolveOwner = async (
  organizationId: string,
  ownerMembershipId: string | null | undefined,
) => {
  if (!ownerMembershipId) return { ok: true as const, id: null };
  const row = await prisma.membership.findFirst({
    where: { id: ownerMembershipId, organizationId, employmentStatus: { not: "exited" } },
    select: { id: true },
  });
  if (!row) return { ok: false as const };
  return { ok: true as const, id: row.id };
};

export const costCenterRouter = Router();

costCenterRouter.get(
  "/",
  ...readGuards,
  runAsync(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const status = parseStatusFilter(req.query.status);
    const rows = await prisma.costCenter.findMany({
      where: {
        organizationId: req.organizationId!,
        ...(status === "all" ? {} : { status }),
        ...(search ? { OR: [{ name: { contains: search } }, { code: { contains: search } }] } : {}),
      },
      include: ownerInclude,
      orderBy: { name: "asc" },
    });
    const counts = await Promise.all(
      rows.map((row) =>
        countOpenCostCenterAssignments(prisma, req.organizationId!, row.id).then(
          (assignedEmployees) => ({
            id: row.id,
            assignedEmployees,
          }),
        ),
      ),
    );
    const countMap = new Map(counts.map((row) => [row.id, row.assignedEmployees]));
    res.json({
      success: true,
      data: rows.map((row) =>
        serializeCostCenter(row, { assignedEmployees: countMap.get(row.id) ?? 0 }),
      ),
    });
  }),
);

costCenterRouter.post(
  "/",
  ...manageGuards,
  runAsync(async (req, res) => {
    const parsed = financialCenterBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? FINANCIAL_CENTER_MESSAGES.invalidDetails,
      });
      return;
    }
    const name = normalizeCenterLabel(parsed.data.name);
    const code = parsed.data.code.trim();
    const keys = centerKeys(name, code);
    const owner = await resolveOwner(req.organizationId!, parsed.data.ownerMembershipId);
    if (!owner.ok) {
      res.status(400).json({ success: false, message: FINANCIAL_CENTER_MESSAGES.ownerInvalid });
      return;
    }
    const clash = await prisma.costCenter.findFirst({
      where: {
        organizationId: req.organizationId!,
        OR: [{ nameKey: keys.nameKey }, { codeKey: keys.codeKey }],
      },
      select: { id: true, nameKey: true, codeKey: true },
    });
    if (clash) {
      res.status(409).json({
        success: false,
        message:
          clash.codeKey === keys.codeKey
            ? FINANCIAL_CENTER_MESSAGES.duplicateCode
            : FINANCIAL_CENTER_MESSAGES.duplicateName,
      });
      return;
    }
    const row = await prisma.costCenter.create({
      data: {
        organizationId: req.organizationId!,
        name,
        code,
        ...keys,
        ownerMembershipId: owner.id,
        budgetAmount: parsed.data.budgetAmount ?? null,
        status: parsed.data.status ?? "active",
        createdByUserId: req.user?.id,
        updatedByUserId: req.user?.id,
      },
      include: ownerInclude,
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user?.id,
      actorName: actorDisplayName(req.user),
      action: "CREATE",
      entityType: "cost_center",
      entityId: row.id,
      module: "operations",
      feature: "org_structure",
      description: `Created cost center ${row.name} (${row.code}).`,
    });
    res.status(201).json({
      success: true,
      message: "Cost center created.",
      data: serializeCostCenter(row, { assignedEmployees: 0 }),
    });
  }),
);

costCenterRouter.patch(
  "/:id",
  ...manageGuards,
  runAsync(async (req, res) => {
    const parsed = financialCenterBodySchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? FINANCIAL_CENTER_MESSAGES.invalidDetails,
      });
      return;
    }
    const existing = await prisma.costCenter.findFirst({
      where: { id: String(req.params.id), organizationId: req.organizationId! },
      include: ownerInclude,
    });
    if (!existing) {
      res.status(404).json({ success: false, message: FINANCIAL_CENTER_MESSAGES.notFound });
      return;
    }
    const name = parsed.data.name ? normalizeCenterLabel(parsed.data.name) : existing.name;
    const code = parsed.data.code?.trim() ?? existing.code;
    const keys = centerKeys(name, code);
    let ownerMembershipId = existing.ownerMembershipId;
    if (parsed.data.ownerMembershipId !== undefined) {
      const owner = await resolveOwner(req.organizationId!, parsed.data.ownerMembershipId);
      if (!owner.ok) {
        res.status(400).json({ success: false, message: FINANCIAL_CENTER_MESSAGES.ownerInvalid });
        return;
      }
      ownerMembershipId = owner.id;
    }
    const clash = await prisma.costCenter.findFirst({
      where: {
        organizationId: req.organizationId!,
        id: { not: existing.id },
        OR: [{ nameKey: keys.nameKey }, { codeKey: keys.codeKey }],
      },
      select: { codeKey: true, nameKey: true },
    });
    if (clash) {
      res.status(409).json({
        success: false,
        message:
          clash.codeKey === keys.codeKey
            ? FINANCIAL_CENTER_MESSAGES.duplicateCode
            : FINANCIAL_CENTER_MESSAGES.duplicateName,
      });
      return;
    }
    const nextStatus = parsed.data.status ?? existing.status;
    if (nextStatus === "inactive" && existing.status === "active") {
      const assigned = await countOpenCostCenterAssignments(
        prisma,
        req.organizationId!,
        existing.id,
      );
      if (assigned > 0) {
        res
          .status(409)
          .json({ success: false, message: FINANCIAL_CENTER_MESSAGES.assignedEmployees });
        return;
      }
    }
    const row = await prisma.costCenter.update({
      where: { id: existing.id },
      data: {
        name,
        code,
        nameKey: keys.nameKey,
        codeKey: keys.codeKey,
        ownerMembershipId,
        budgetAmount:
          parsed.data.budgetAmount === undefined ? existing.budgetAmount : parsed.data.budgetAmount,
        status: nextStatus,
        updatedByUserId: req.user?.id,
      },
      include: ownerInclude,
    });
    const assignedEmployees = await countOpenCostCenterAssignments(
      prisma,
      req.organizationId!,
      row.id,
    );
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user?.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "cost_center",
      entityId: row.id,
      module: "operations",
      feature: "org_structure",
      description: `Updated cost center ${row.name}.`,
    });
    res.json({
      success: true,
      message: "Cost center updated.",
      data: serializeCostCenter(row, { assignedEmployees }),
    });
  }),
);

export const revenueCenterRouter = Router();

revenueCenterRouter.get(
  "/",
  ...revenueReadGuards,
  runAsync(async (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
    const status = parseStatusFilter(req.query.status);
    const rows = await prisma.revenueCenter.findMany({
      where: {
        organizationId: req.organizationId!,
        ...(status === "all" ? {} : { status }),
        ...(search ? { OR: [{ name: { contains: search } }, { code: { contains: search } }] } : {}),
      },
      include: ownerInclude,
      orderBy: { name: "asc" },
    });
    const counts = await Promise.all(
      rows.map((row) =>
        countOpenRevenueCenterAssignments(prisma, req.organizationId!, row.id).then(
          (assignedEmployees) => ({ id: row.id, assignedEmployees }),
        ),
      ),
    );
    const countMap = new Map(counts.map((row) => [row.id, row.assignedEmployees]));
    res.json({
      success: true,
      data: rows.map((row) =>
        serializeRevenueCenter(row, { assignedEmployees: countMap.get(row.id) ?? 0 }),
      ),
    });
  }),
);

revenueCenterRouter.post(
  "/",
  ...revenueManageGuards,
  runAsync(async (req, res) => {
    const parsed = financialCenterBodySchema.omit({ budgetAmount: true }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? FINANCIAL_CENTER_MESSAGES.invalidDetails,
      });
      return;
    }
    const name = normalizeCenterLabel(parsed.data.name);
    const code = parsed.data.code.trim();
    const keys = centerKeys(name, code);
    const owner = await resolveOwner(req.organizationId!, parsed.data.ownerMembershipId);
    if (!owner.ok) {
      res.status(400).json({ success: false, message: FINANCIAL_CENTER_MESSAGES.ownerInvalid });
      return;
    }
    const clash = await prisma.revenueCenter.findFirst({
      where: {
        organizationId: req.organizationId!,
        OR: [{ nameKey: keys.nameKey }, { codeKey: keys.codeKey }],
      },
      select: { nameKey: true, codeKey: true },
    });
    if (clash) {
      res.status(409).json({
        success: false,
        message:
          clash.codeKey === keys.codeKey
            ? FINANCIAL_CENTER_MESSAGES.duplicateCode
            : FINANCIAL_CENTER_MESSAGES.duplicateName,
      });
      return;
    }
    const row = await prisma.revenueCenter.create({
      data: {
        organizationId: req.organizationId!,
        name,
        code,
        ...keys,
        ownerMembershipId: owner.id,
        status: parsed.data.status ?? "active",
        createdByUserId: req.user?.id,
        updatedByUserId: req.user?.id,
      },
      include: ownerInclude,
    });
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user?.id,
      actorName: actorDisplayName(req.user),
      action: "CREATE",
      entityType: "revenue_center",
      entityId: row.id,
      module: "operations",
      feature: "org_structure",
      description: `Created revenue center ${row.name} (${row.code}).`,
    });
    res.status(201).json({
      success: true,
      message: "Revenue center created.",
      data: serializeRevenueCenter(row, { assignedEmployees: 0 }),
    });
  }),
);

revenueCenterRouter.patch(
  "/:id",
  ...revenueManageGuards,
  runAsync(async (req, res) => {
    const parsed = financialCenterBodySchema
      .omit({ budgetAmount: true })
      .partial()
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? FINANCIAL_CENTER_MESSAGES.invalidDetails,
      });
      return;
    }
    const existing = await prisma.revenueCenter.findFirst({
      where: { id: String(req.params.id), organizationId: req.organizationId! },
      include: ownerInclude,
    });
    if (!existing) {
      res.status(404).json({ success: false, message: FINANCIAL_CENTER_MESSAGES.notFound });
      return;
    }
    const name = parsed.data.name ? normalizeCenterLabel(parsed.data.name) : existing.name;
    const code = parsed.data.code?.trim() ?? existing.code;
    const keys = centerKeys(name, code);
    let ownerMembershipId = existing.ownerMembershipId;
    if (parsed.data.ownerMembershipId !== undefined) {
      const owner = await resolveOwner(req.organizationId!, parsed.data.ownerMembershipId);
      if (!owner.ok) {
        res.status(400).json({ success: false, message: FINANCIAL_CENTER_MESSAGES.ownerInvalid });
        return;
      }
      ownerMembershipId = owner.id;
    }
    const clash = await prisma.revenueCenter.findFirst({
      where: {
        organizationId: req.organizationId!,
        id: { not: existing.id },
        OR: [{ nameKey: keys.nameKey }, { codeKey: keys.codeKey }],
      },
      select: { codeKey: true, nameKey: true },
    });
    if (clash) {
      res.status(409).json({
        success: false,
        message:
          clash.codeKey === keys.codeKey
            ? FINANCIAL_CENTER_MESSAGES.duplicateCode
            : FINANCIAL_CENTER_MESSAGES.duplicateName,
      });
      return;
    }
    const nextStatus = parsed.data.status ?? existing.status;
    if (nextStatus === "inactive" && existing.status === "active") {
      const assigned = await countOpenRevenueCenterAssignments(
        prisma,
        req.organizationId!,
        existing.id,
      );
      if (assigned > 0) {
        res
          .status(409)
          .json({ success: false, message: FINANCIAL_CENTER_MESSAGES.assignedEmployees });
        return;
      }
    }
    const row = await prisma.revenueCenter.update({
      where: { id: existing.id },
      data: {
        name,
        code,
        nameKey: keys.nameKey,
        codeKey: keys.codeKey,
        ownerMembershipId,
        status: nextStatus,
        updatedByUserId: req.user?.id,
      },
      include: ownerInclude,
    });
    const assignedEmployees = await countOpenRevenueCenterAssignments(
      prisma,
      req.organizationId!,
      row.id,
    );
    await writeAuditLog(prisma, {
      organizationId: req.organizationId!,
      actorUserId: req.user?.id,
      actorName: actorDisplayName(req.user),
      action: "UPDATE",
      entityType: "revenue_center",
      entityId: row.id,
      module: "operations",
      feature: "org_structure",
      description: `Updated revenue center ${row.name}.`,
    });
    res.json({
      success: true,
      message: "Revenue center updated.",
      data: serializeRevenueCenter(row, { assignedEmployees }),
    });
  }),
);
