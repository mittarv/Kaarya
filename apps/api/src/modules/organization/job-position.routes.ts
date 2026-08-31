import { Router } from "express";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { seedJobPositionPermissions } from "../../lib/job-position-access.js";
import { countJobPositionDependencies } from "../../lib/org-dependencies.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { ACCESS_MESSAGES, validateAccessConfig } from "./access.validation.js";
import { accessSnapshot, serializeAccessConfig } from "./serialize-access.js";
import { JOB_POSITION_MESSAGES, validateJobPosition } from "./job-position.validation.js";
import { jobPositionSnapshot, serializeJobPosition } from "./serialize-job-position.js";
import { trimAccessConfigToCatalog } from "../../lib/access-catalog.js";

const jobPositionRouter = Router();
const positionRead = [
  requireAuth,
  requireAnyPermission("structure.view", "structure.manage"),
] as const;
const positionWrite = [requireAuth, requirePermission("structure.manage")] as const;
const positionAccessAdmin = [requireAuth, requirePermission("roles.manage")] as const;

const positionInclude = {
  department: { select: { id: true, name: true } },
} as const;

const fieldMessage = (fields: Record<string, string>) =>
  fields.departmentId === JOB_POSITION_MESSAGES.departmentInvalid
    ? JOB_POSITION_MESSAGES.departmentInvalid
    : JOB_POSITION_MESSAGES.fieldsInvalid;

const notFound = (res: { status: (code: number) => { json: (body: unknown) => void } }) => {
  res.status(404).json({ success: false, message: JOB_POSITION_MESSAGES.notFound });
};

const loadPosition = (organizationId: string, positionId: string) =>
  prisma.jobPosition.findFirst({
    where: { id: positionId, organizationId },
    include: positionInclude,
  });

const nameTaken = async (
  organizationId: string,
  departmentId: string,
  nameKey: string,
  excludeId?: string,
) => {
  const existing = await prisma.jobPosition.findFirst({
    where: {
      organizationId,
      departmentId,
      nameKey,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
  return Boolean(existing);
};

const enabledProductModuleIds = async (organizationId: string) => {
  const rows = await prisma.organizationModule.findMany({
    where: { organizationId, enabled: true },
    select: { moduleId: true },
  });
  return rows.map((row) => row.moduleId);
};

jobPositionRouter.get("/", ...positionRead, async (req: AuthedRequest, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const departmentId =
    typeof req.query.departmentId === "string" ? req.query.departmentId.trim() : "";
  const rows = await prisma.jobPosition.findMany({
    where: {
      organizationId: req.organizationId,
      ...(departmentId ? { departmentId } : {}),
      ...(search ? { name: { contains: search } } : {}),
    },
    include: positionInclude,
    orderBy: [{ department: { name: "asc" } }, { name: "asc" }],
  });
  res.json({ success: true, data: rows.map((row) => serializeJobPosition(row)) });
});

jobPositionRouter.get(
  "/:positionId/access",
  ...positionAccessAdmin,
  async (req: AuthedRequest, res) => {
    const position = await loadPosition(req.organizationId!, String(req.params.positionId));
    if (!position) {
      notFound(res);
      return;
    }
    const permissions = await prisma.jobPositionPermission.findMany({
      where: { jobPositionId: position.id },
    });
    const enabled = await enabledProductModuleIds(req.organizationId!);
    res.json({
      success: true,
      data: {
        position: serializeJobPosition(position),
        ...serializeAccessConfig(permissions, undefined, enabled),
      },
    });
  },
);

jobPositionRouter.put(
  "/:positionId/access",
  ...positionAccessAdmin,
  async (req: AuthedRequest, res) => {
    const position = await loadPosition(req.organizationId!, String(req.params.positionId));
    if (!position) {
      notFound(res);
      return;
    }
    const enabled = await enabledProductModuleIds(req.organizationId!);
    const parsed = validateAccessConfig(req.body ?? {});
    if (!parsed.values) {
      res.status(400).json({
        success: false,
        message: ACCESS_MESSAGES.fieldsInvalid,
        fields: parsed.fields,
      });
      return;
    }
    const values = trimAccessConfigToCatalog(parsed.values, enabled);
    const beforeRows = await prisma.jobPositionPermission.findMany({
      where: { jobPositionId: position.id },
    });
    const before = serializeAccessConfig(beforeRows, undefined, enabled);
    try {
      const config = await prisma.$transaction(async (tx) => {
        await tx.jobPositionPermission.deleteMany({ where: { jobPositionId: position.id } });
        if (values.grants.length) {
          await tx.jobPositionPermission.createMany({
            data: values.grants.map((grant) => ({
              jobPositionId: position.id,
              permission: grant.permission,
              scope: grant.scope,
            })),
          });
        }
        const updated = await tx.jobPositionPermission.findMany({
          where: { jobPositionId: position.id },
        });
        const next = serializeAccessConfig(
          updated,
          { modules: values.modules, features: values.features },
          enabled,
        );
        await writeAuditLog(tx, {
          organizationId: req.organizationId!,
          actorUserId: req.user!.id,
          actorName: actorDisplayName(req.user),
          action: "JOB_POSITION_ACCESS_UPDATED",
          entityType: "job_position",
          entityId: position.id,
          ...snapshotDiff(accessSnapshot(before), accessSnapshot(next)),
        });
        return next;
      });
      res.json({
        success: true,
        message: "Job position access updated successfully.",
        data: {
          position: serializeJobPosition(position),
          ...config,
        },
      });
    } catch {
      res.status(500).json({ success: false, message: ACCESS_MESSAGES.saveFailed });
    }
  },
);

jobPositionRouter.get("/:positionId", ...positionRead, async (req: AuthedRequest, res) => {
  const position = await loadPosition(req.organizationId!, String(req.params.positionId));
  if (!position) {
    notFound(res);
    return;
  }
  res.json({ success: true, data: serializeJobPosition(position) });
});

jobPositionRouter.post("/", ...positionWrite, async (req: AuthedRequest, res) => {
  const parsed = validateJobPosition(req.body ?? {});
  if (!parsed.values) {
    res.status(400).json({
      success: false,
      message: fieldMessage(parsed.fields),
      fields: parsed.fields,
    });
    return;
  }

  const departmentCount = await prisma.department.count({
    where: { organizationId: req.organizationId },
  });
  if (!departmentCount) {
    res.status(400).json({
      success: false,
      code: "departments_required",
      message: JOB_POSITION_MESSAGES.departmentRequired,
    });
    return;
  }

  const department = await prisma.department.findFirst({
    where: { id: parsed.values.departmentId!, organizationId: req.organizationId },
    select: { id: true },
  });
  if (!department) {
    res.status(400).json({
      success: false,
      message: JOB_POSITION_MESSAGES.fieldsInvalid,
      fields: { departmentId: JOB_POSITION_MESSAGES.departmentInvalid },
    });
    return;
  }

  if (await nameTaken(req.organizationId!, department.id, parsed.values.nameKey)) {
    res.status(409).json({
      success: false,
      message: JOB_POSITION_MESSAGES.duplicate,
      fields: { name: JOB_POSITION_MESSAGES.duplicate },
    });
    return;
  }

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.jobPosition.create({
        data: {
          organizationId: req.organizationId!,
          departmentId: department.id,
          name: parsed.values!.name,
          nameKey: parsed.values!.nameKey,
          createdByUserId: req.user!.id,
          updatedByUserId: req.user!.id,
        },
        include: positionInclude,
      });
      await seedJobPositionPermissions(tx, row.id);
      const serialized = serializeJobPosition(row);
      await writeAuditLog(tx, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "JOB_POSITION_CREATED",
        entityType: "job_position",
        entityId: row.id,
        ...snapshotDiff({}, jobPositionSnapshot(serialized)),
      });
      return serialized;
    });
    res.status(201).json({
      success: true,
      message: "Job position created successfully.",
      data: saved,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({
        success: false,
        message: JOB_POSITION_MESSAGES.duplicate,
        fields: { name: JOB_POSITION_MESSAGES.duplicate },
      });
      return;
    }
    res.status(500).json({ success: false, message: JOB_POSITION_MESSAGES.serverError });
  }
});

jobPositionRouter.put("/:positionId", ...positionWrite, async (req: AuthedRequest, res) => {
  const position = await loadPosition(req.organizationId!, String(req.params.positionId));
  if (!position) {
    notFound(res);
    return;
  }

  const parsed = validateJobPosition(req.body ?? {}, { requireDepartment: false });
  if (!parsed.values) {
    res.status(400).json({
      success: false,
      message: JOB_POSITION_MESSAGES.fieldsInvalid,
      fields: parsed.fields,
    });
    return;
  }

  if (
    await nameTaken(req.organizationId!, position.departmentId, parsed.values.nameKey, position.id)
  ) {
    res.status(409).json({
      success: false,
      message: JOB_POSITION_MESSAGES.duplicate,
      fields: { name: JOB_POSITION_MESSAGES.duplicate },
    });
    return;
  }

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.jobPosition.update({
        where: { id: position.id, organizationId: req.organizationId },
        data: {
          name: parsed.values!.name,
          nameKey: parsed.values!.nameKey,
          updatedByUserId: req.user!.id,
        },
        include: positionInclude,
      });
      const serialized = serializeJobPosition(row);
      await writeAuditLog(tx, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "JOB_POSITION_UPDATED",
        entityType: "job_position",
        entityId: row.id,
        ...snapshotDiff(
          jobPositionSnapshot(serializeJobPosition(position)),
          jobPositionSnapshot(serialized),
        ),
      });
      return serialized;
    });
    res.json({
      success: true,
      message: "Job position updated successfully.",
      data: saved,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({
        success: false,
        message: JOB_POSITION_MESSAGES.duplicate,
        fields: { name: JOB_POSITION_MESSAGES.duplicate },
      });
      return;
    }
    res.status(500).json({ success: false, message: JOB_POSITION_MESSAGES.serverError });
  }
});

jobPositionRouter.delete("/:positionId", ...positionWrite, async (req: AuthedRequest, res) => {
  const position = await loadPosition(req.organizationId!, String(req.params.positionId));
  if (!position) {
    notFound(res);
    return;
  }

  const dependencies = await countJobPositionDependencies(prisma, req.organizationId!, position.id);
  if (dependencies.total > 0) {
    res.status(409).json({
      success: false,
      code: "job_position_in_use",
      message: JOB_POSITION_MESSAGES.dependency,
      dependencies,
    });
    return;
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.jobPosition.delete({
        where: { id: position.id, organizationId: req.organizationId },
      });
      await writeAuditLog(tx, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "JOB_POSITION_REMOVED",
        entityType: "job_position",
        entityId: position.id,
        ...snapshotDiff(jobPositionSnapshot(serializeJobPosition(position)), {}),
      });
    });
    res.json({ success: true, message: "Job position removed successfully." });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
      const fallbackDependencies = await countJobPositionDependencies(
        prisma,
        req.organizationId!,
        position.id,
      );
      res.status(409).json({
        success: false,
        code: "job_position_in_use",
        message: JOB_POSITION_MESSAGES.dependency,
        dependencies: fallbackDependencies,
      });
      return;
    }
    res.status(500).json({ success: false, message: JOB_POSITION_MESSAGES.serverError });
  }
});

export default jobPositionRouter;
