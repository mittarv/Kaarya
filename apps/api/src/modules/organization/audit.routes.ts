import { Router } from "express";
import { z } from "zod";
import {
  actorDisplayName,
  humanAuditDescription,
  importantAuditWhere,
  writeAuditLog,
} from "../../lib/audit.js";
import { loadFieldPolicies } from "../../lib/field-sensitivity.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { auditCsvHeader, auditCsvRow, serializeAuditLog } from "./serialize-audit.js";

const auditRouter = Router();
const viewer = [requireAuth, requirePermission("audit.view")] as const;
const exporter = [requireAuth, requirePermission("audit.export")] as const;
const manager = [requireAuth, requirePermission("audit.manage")] as const;

const RETENTION_YEARS = [1, 2, 3] as const;

const listQuery = z.object({
  search: z.string().trim().max(191).optional(),
  module: z.string().trim().max(64).optional(),
  feature: z.string().trim().max(64).optional(),
  action: z.string().trim().max(64).optional(),
  status: z.enum(["SUCCESS", "FAILED"]).optional(),
  actorUserId: z.string().trim().max(64).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

const retentionCutoff = (years: number) => {
  const date = new Date();
  date.setFullYear(date.getFullYear() - years);
  return date;
};

const retentionYearsFor = async (organizationId: string) => {
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { auditRetentionYears: true },
  });
  return org?.auditRetentionYears || 1;
};

const retentionWhere = async (organizationId: string) => ({
  ...importantAuditWhere,
  organizationId,
  createdAt: { gte: retentionCutoff(await retentionYearsFor(organizationId)) },
});

const buildWhere = async (organizationId: string, query: z.infer<typeof listQuery>) => {
  const cutoff = retentionCutoff(await retentionYearsFor(organizationId));
  const from = query.from ? new Date(query.from) : null;
  const to = query.to ? new Date(query.to) : null;
  const createdAt: { gte?: Date; lte?: Date } = { gte: cutoff };
  if (from && from > cutoff) {
    createdAt.gte = from;
  }
  if (to) {
    createdAt.lte = to;
  }
  const search = query.search?.trim();
  return {
    ...importantAuditWhere,
    organizationId,
    createdAt,
    ...(query.module ? { module: query.module } : {}),
    ...(query.feature ? { feature: query.feature } : {}),
    ...(query.action ? { action: query.action } : {}),
    ...(query.status ? { status: query.status } : {}),
    ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
    ...(search
      ? {
          OR: [
            { actorName: { contains: search } },
            { description: { contains: search } },
            { resourceId: { contains: search } },
            { resourceType: { contains: search } },
            { feature: { contains: search } },
            { action: { contains: search } },
          ],
        }
      : {}),
  };
};

auditRouter.get("/", ...viewer, async (req: AuthedRequest, res) => {
  const parsed = listQuery.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid audit filters." });
    return;
  }
  const where = await buildWhere(req.organizationId!, parsed.data);
  const skip = (parsed.data.page - 1) * parsed.data.pageSize;
  const [total, rows, org, policies] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      skip,
      take: parsed.data.pageSize,
    }),
    prisma.organization.findUnique({
      where: { id: req.organizationId },
      select: { auditRetentionYears: true },
    }),
    loadFieldPolicies(req.organizationId!),
  ]);
  res.json({
    success: true,
    data: {
      items: rows.map((row) => serializeAuditLog(row, policies)),
      page: parsed.data.page,
      pageSize: parsed.data.pageSize,
      total,
      retentionYears: org?.auditRetentionYears ?? 1,
    },
  });
});

auditRouter.get("/options", ...viewer, async (req: AuthedRequest, res) => {
  const orgId = req.organizationId!;
  const where = await retentionWhere(orgId);
  const [modules, features, actions, actors] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      distinct: ["module"],
      select: { module: true },
      orderBy: { module: "asc" },
      take: 100,
    }),
    prisma.auditLog.findMany({
      where,
      distinct: ["feature"],
      select: { feature: true },
      orderBy: { feature: "asc" },
      take: 100,
    }),
    prisma.auditLog.findMany({
      where,
      distinct: ["action"],
      select: { action: true },
      orderBy: { action: "asc" },
      take: 100,
    }),
    prisma.auditLog.findMany({
      where: { ...where, actorUserId: { not: null } },
      distinct: ["actorUserId"],
      select: { actorUserId: true, actorName: true },
      orderBy: { actorName: "asc" },
      take: 100,
    }),
  ]);
  res.json({
    success: true,
    data: {
      modules: modules.map((row) => row.module),
      features: features.map((row) => row.feature),
      actions: actions.map((row) => row.action),
      actors: actors
        .filter((row) => row.actorUserId)
        .map((row) => ({ id: row.actorUserId!, name: row.actorName })),
      statuses: ["SUCCESS", "FAILED"],
      retentionYears: [...RETENTION_YEARS],
    },
  });
});

auditRouter.get("/settings", ...manager, async (req: AuthedRequest, res) => {
  const org = await prisma.organization.findUnique({
    where: { id: req.organizationId },
    select: { auditRetentionYears: true },
  });
  res.json({
    success: true,
    data: {
      retentionYears: org?.auditRetentionYears ?? 1,
      options: [...RETENTION_YEARS],
    },
  });
});

auditRouter.patch("/settings", ...manager, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      retentionYears: z
        .number()
        .int()
        .refine((value) => RETENTION_YEARS.includes(value as 1 | 2 | 3)),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: "Choose a retention period of 1, 2, or 3 years." });
    return;
  }
  const existing = await prisma.organization.findUnique({
    where: { id: req.organizationId },
    select: { auditRetentionYears: true },
  });
  if (!existing) {
    res.status(404).json({ success: false, message: "Entity not found." });
    return;
  }
  const before = { retentionYears: existing.auditRetentionYears };
  const after = { retentionYears: parsed.data.retentionYears };
  const organization = await prisma.$transaction(async (tx) => {
    const updated = await tx.organization.update({
      where: { id: req.organizationId },
      data: { auditRetentionYears: parsed.data.retentionYears },
      select: { auditRetentionYears: true },
    });
    await writeAuditLog(tx, {
      organizationId: req.organizationId!,
      actorUserId: req.user!.id,
      actorName: actorDisplayName(req.user),
      action: "CONFIGURATION_CHANGE",
      module: "administration",
      feature: "audit_trail",
      entityType: "audit_settings",
      entityId: req.organizationId!,
      description: `Audit retention changed to ${parsed.data.retentionYears} year(s)`,
      changedFields: ["retentionYears"],
      previousValues: before,
      updatedValues: after,
    });
    return updated;
  });
  res.json({
    success: true,
    message: "Audit retention updated.",
    data: { retentionYears: organization.auditRetentionYears, options: [...RETENTION_YEARS] },
  });
});

auditRouter.get("/export", ...exporter, async (req: AuthedRequest, res) => {
  const parsed = listQuery.omit({ page: true, pageSize: true }).safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid audit export filters." });
    return;
  }
  const where = await buildWhere(req.organizationId!, {
    ...parsed.data,
    page: 1,
    pageSize: 100,
  });
  const rows = await prisma.auditLog.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 5000,
    select: {
      id: true,
      createdAt: true,
      actorName: true,
      module: true,
      feature: true,
      action: true,
      resourceType: true,
      resourceId: true,
      description: true,
      status: true,
      changedFields: true,
    },
  });
  const items = rows.map((row) => ({
    id: String(row.id),
    createdAt: row.createdAt.toISOString(),
    actorName: row.actorName,
    module: row.module,
    feature: row.feature,
    action: row.action,
    entityType: row.resourceType,
    entityId: row.resourceId,
    description:
      row.description ||
      humanAuditDescription({
        action: row.action,
        entityType: row.resourceType,
        changedFields: Array.isArray(row.changedFields)
          ? row.changedFields.map((entry) => String(entry))
          : [],
      }),
    status: row.status,
  }));
  const csv = [auditCsvHeader.join(","), ...items.map(auditCsvRow)].join("\n");
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="audit-trail-${new Date().toISOString().slice(0, 10)}.csv"`,
  );
  res.send(csv);
  void writeAuditLog(prisma, {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
    action: "EXPORT",
    module: "administration",
    feature: "audit_trail",
    entityType: "audit_log",
    entityId: req.organizationId!,
    description: `Exported ${items.length} audit log row(s)`,
    changedFields: [],
    metadata: { rows: items.length },
  }).catch(() => undefined);
});

auditRouter.get("/:id", ...viewer, async (req: AuthedRequest, res) => {
  const rawId = String(req.params.id);
  if (!/^\d+$/.test(rawId)) {
    res.status(400).json({ success: false, message: "Invalid audit event id." });
    return;
  }
  const id = BigInt(rawId);
  const where = await retentionWhere(req.organizationId!);
  const row = await prisma.auditLog.findFirst({
    where: { ...where, id },
  });
  if (!row) {
    res.status(404).json({ success: false, message: "Audit event not found." });
    return;
  }
  res.json({
    success: true,
    data: serializeAuditLog(row, await loadFieldPolicies(req.organizationId!)),
  });
});

export default auditRouter;
