import { Router } from "express";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { LEGAL_ENTITY_MESSAGES, nameKeyFor } from "./statutory.constants.js";
import {
  countActiveSchemes,
  countOpenLegalEntityAssignments,
  parseStatusFilter,
} from "./statutory.shared.js";
import { createLegalEntitySchema, patchLegalEntitySchema } from "./statutory.validation.js";
import { legalEntitySnapshot, serializeLegalEntity } from "./serialize-statutory.js";

const legalEntityRouter = Router();

const listRead = [
  requireAuth,
  requireAnyPermission(
    "legal_entity.manage",
    "statutory_scheme.manage",
    "statutory_rate.manage",
    "filing_requirement.manage",
    "filing_status.track",
  ),
] as const;

const manageWrite = [requireAuth, requirePermission("legal_entity.manage")] as const;

const optionsRead = [
  requireAuth,
  requireAnyPermission(
    "legal_entity.manage",
    "statutory_scheme.manage",
    "statutory_rate.manage",
    "filing_requirement.manage",
    "filing_status.track",
    "people.edit",
    "people.read",
  ),
] as const;

const loadEntity = (organizationId: string, id: string) =>
  prisma.legalEntity.findFirst({
    where: { id, organizationId },
    include: { _count: { select: { schemes: true, assignments: true } } },
  });

legalEntityRouter.get("/", ...listRead, async (req: AuthedRequest, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const status = parseStatusFilter(req.query.status);
  const rows = await prisma.legalEntity.findMany({
    where: {
      organizationId: req.organizationId,
      ...(status === "all" ? {} : { status }),
      ...(search
        ? {
            OR: [
              { name: { contains: search } },
              { country: { contains: search } },
              { currency: { contains: search } },
            ],
          }
        : {}),
    },
    include: { _count: { select: { schemes: true, assignments: true } } },
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map(serializeLegalEntity) });
});

legalEntityRouter.get("/options", ...optionsRead, async (req: AuthedRequest, res) => {
  const rows = await prisma.legalEntity.findMany({
    where: { organizationId: req.organizationId, status: "active" },
    orderBy: { name: "asc" },
  });
  res.json({
    success: true,
    data: rows.map((row) => serializeLegalEntity({ ...row, _count: undefined })),
  });
});

legalEntityRouter.get("/:id", ...listRead, async (req: AuthedRequest, res) => {
  const row = await loadEntity(req.organizationId!, String(req.params.id));
  if (!row) {
    res.status(404).json({ success: false, message: LEGAL_ENTITY_MESSAGES.notFound });
    return;
  }
  res.json({ success: true, data: serializeLegalEntity(row) });
});

legalEntityRouter.post("/", ...manageWrite, async (req: AuthedRequest, res) => {
  const parsed = createLegalEntitySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid legal entity.",
    });
    return;
  }

  const nameKey = nameKeyFor(parsed.data.name);
  const taken = await prisma.legalEntity.findFirst({
    where: { organizationId: req.organizationId, nameKey },
    select: { id: true },
  });
  if (taken) {
    res.status(409).json({ success: false, message: LEGAL_ENTITY_MESSAGES.nameTaken });
    return;
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.legalEntity.create({
        data: {
          organizationId: req.organizationId!,
          name: parsed.data.name.trim(),
          nameKey,
          country: parsed.data.country,
          currency: parsed.data.currency,
          status: parsed.data.status,
        },
        include: { _count: { select: { schemes: true, assignments: true } } },
      });
      const serialized = serializeLegalEntity(row);
      await writeAuditLog(tx, {
        ...actor,
        action: "LEGAL_ENTITY_CREATED",
        entityType: "legal_entity",
        entityId: row.id,
        module: "payroll",
        feature: "statutory_compliance",
        ...snapshotDiff({}, legalEntitySnapshot(serialized)),
      });
      return serialized;
    });
    res.status(201).json({
      success: true,
      message: "Legal entity created successfully.",
      data: saved,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({ success: false, message: LEGAL_ENTITY_MESSAGES.nameTaken });
      return;
    }
    throw error;
  }
});

legalEntityRouter.patch("/:id", ...manageWrite, async (req: AuthedRequest, res) => {
  const existing = await loadEntity(req.organizationId!, String(req.params.id));
  if (!existing) {
    res.status(404).json({ success: false, message: LEGAL_ENTITY_MESSAGES.notFound });
    return;
  }

  const parsed = patchLegalEntitySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid legal entity.",
    });
    return;
  }

  const nextName = parsed.data.name?.trim() ?? existing.name;
  const nextNameKey = nameKeyFor(nextName);
  if (nextNameKey !== existing.nameKey) {
    const taken = await prisma.legalEntity.findFirst({
      where: {
        organizationId: req.organizationId,
        nameKey: nextNameKey,
        id: { not: existing.id },
      },
      select: { id: true },
    });
    if (taken) {
      res.status(409).json({ success: false, message: LEGAL_ENTITY_MESSAGES.nameTaken });
      return;
    }
  }

  const nextStatus = parsed.data.status ?? existing.status;
  if (nextStatus === "inactive" && existing.status === "active") {
    const [openAssignments, activeSchemes] = await Promise.all([
      countOpenLegalEntityAssignments(req.organizationId!, existing.id),
      countActiveSchemes(req.organizationId!, existing.id),
    ]);
    if (openAssignments > 0) {
      res.status(400).json({ success: false, message: LEGAL_ENTITY_MESSAGES.hasOpenAssignments });
      return;
    }
    if (activeSchemes > 0) {
      res.status(400).json({ success: false, message: LEGAL_ENTITY_MESSAGES.hasSchemes });
      return;
    }
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };
  const before = legalEntitySnapshot(serializeLegalEntity(existing));

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.legalEntity.update({
        where: { id: existing.id },
        data: {
          name: nextName,
          nameKey: nextNameKey,
          country: parsed.data.country ?? existing.country,
          currency: parsed.data.currency ?? existing.currency,
          status: nextStatus,
        },
        include: { _count: { select: { schemes: true, assignments: true } } },
      });
      const serialized = serializeLegalEntity(row);
      await writeAuditLog(tx, {
        ...actor,
        action:
          nextStatus !== existing.status ? "LEGAL_ENTITY_STATUS_CHANGED" : "LEGAL_ENTITY_UPDATED",
        entityType: "legal_entity",
        entityId: row.id,
        module: "payroll",
        feature: "statutory_compliance",
        ...snapshotDiff(before, legalEntitySnapshot(serialized)),
      });
      return serialized;
    });
    res.json({ success: true, message: "Legal entity updated.", data: saved });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({ success: false, message: LEGAL_ENTITY_MESSAGES.nameTaken });
      return;
    }
    throw error;
  }
});

legalEntityRouter.patch("/:id/status", ...manageWrite, async (req: AuthedRequest, res) => {
  const existing = await loadEntity(req.organizationId!, String(req.params.id));
  if (!existing) {
    res.status(404).json({ success: false, message: LEGAL_ENTITY_MESSAGES.notFound });
    return;
  }
  const status = req.body?.status === "inactive" ? "inactive" : "active";
  if (status === existing.status) {
    res.json({ success: true, data: serializeLegalEntity(existing) });
    return;
  }
  req.body = { status };
  // Reuse patch path logic via internal call pattern — inline deactivation guards
  if (status === "inactive") {
    const [openAssignments, activeSchemes] = await Promise.all([
      countOpenLegalEntityAssignments(req.organizationId!, existing.id),
      countActiveSchemes(req.organizationId!, existing.id),
    ]);
    if (openAssignments > 0) {
      res.status(400).json({ success: false, message: LEGAL_ENTITY_MESSAGES.hasOpenAssignments });
      return;
    }
    if (activeSchemes > 0) {
      res.status(400).json({ success: false, message: LEGAL_ENTITY_MESSAGES.hasSchemes });
      return;
    }
  }

  const actor = {
    organizationId: req.organizationId!,
    actorUserId: req.user!.id,
    actorName: actorDisplayName(req.user),
  };
  const before = legalEntitySnapshot(serializeLegalEntity(existing));
  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.legalEntity.update({
      where: { id: existing.id },
      data: { status },
      include: { _count: { select: { schemes: true, assignments: true } } },
    });
    const serialized = serializeLegalEntity(row);
    await writeAuditLog(tx, {
      ...actor,
      action: "LEGAL_ENTITY_STATUS_CHANGED",
      entityType: "legal_entity",
      entityId: row.id,
      module: "payroll",
      feature: "statutory_compliance",
      ...snapshotDiff(before, legalEntitySnapshot(serialized)),
    });
    return serialized;
  });
  res.json({ success: true, message: "Legal entity status updated.", data: saved });
});

export default legalEntityRouter;
