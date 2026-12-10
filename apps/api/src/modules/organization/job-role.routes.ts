import { Router } from "express";
import {
  permissionsOfDisabledModules,
  trimAccessConfigToCatalog,
} from "../../lib/access-catalog.js";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { seedJobRolePermissions } from "../../lib/job-role-access.js";
import { deletedJobRoleParentKey, jobRoleParentKey } from "../../lib/names.js";
import { countJobRoleDependencies } from "../../lib/org-dependencies.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { rejectEntityStructureWrite } from "../../lib/structure-catalog-guard.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { ACCESS_MESSAGES, validateAccessConfig } from "./access.validation.js";
import { ensureOrgModules } from "../payroll/ensure-org-modules.js";
import { accessSnapshot, serializeAccessConfig } from "./serialize-access.js";
import { JOB_ROLE_MESSAGES, validateJobRole } from "./job-role.validation.js";
import { jobRoleSnapshot, serializeJobRole } from "./serialize-job-role.js";

const jobRoleRouter = Router();
const roleRead = [requireAuth, requireAnyPermission("structure.view", "structure.manage")] as const;
const roleWrite = [
  requireAuth,
  requirePermission("structure.manage"),
  rejectEntityStructureWrite,
] as const;
const roleAccessAdmin = [requireAuth, requirePermission("roles.manage")] as const;

const roleInclude = {
  department: { select: { id: true, name: true } },
  _count: {
    select: {
      memberships: {
        where: { employmentStatus: { not: "exited" } },
      },
    },
  },
} as const;

const notFound = (res: { status: (code: number) => { json: (body: unknown) => void } }) => {
  res.status(404).json({ success: false, message: JOB_ROLE_MESSAGES.notFound });
};

/** Soft-deleted titles stay in the table for history but are gone from the API. */
const loadRole = (organizationId: string, roleId: string) =>
  prisma.designation.findFirst({
    where: { id: roleId, organizationId, deletedAt: null },
    include: roleInclude,
  });

const resolveDepartment = async (organizationId: string, departmentId: string | null) => {
  if (!departmentId) {
    return {
      ok: false as const,
      message: JOB_ROLE_MESSAGES.departmentRequired,
      field: "departmentId",
    };
  }

  const department = await prisma.department.findFirst({
    where: { id: departmentId, organizationId },
    select: { id: true, status: true },
  });
  if (!department) {
    return {
      ok: false as const,
      message: JOB_ROLE_MESSAGES.parentInvalid,
      field: "departmentId",
    };
  }
  if (department.status !== "active") {
    return {
      ok: false as const,
      message: JOB_ROLE_MESSAGES.departmentInactive,
      field: "departmentId",
    };
  }

  return {
    ok: true as const,
    departmentId: department.id,
    parentKey: jobRoleParentKey(department.id),
  };
};

const nameTaken = async (
  organizationId: string,
  parentKey: string,
  nameKey: string,
  excludeId?: string,
) => {
  const existing = await prisma.designation.findFirst({
    where: {
      organizationId,
      parentKey,
      nameKey,
      deletedAt: null,
      ...(excludeId ? { id: { not: excludeId } } : {}),
    },
    select: { id: true },
  });
  return Boolean(existing);
};

const enabledProductModuleIds = async (organizationId: string) => {
  await ensureOrgModules(prisma, organizationId);
  const rows = await prisma.organizationModule.findMany({
    where: { organizationId, enabled: true },
    select: { moduleId: true },
  });
  return rows.map((row) => row.moduleId);
};

jobRoleRouter.get("/", ...roleRead, async (req: AuthedRequest, res) => {
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const departmentId =
    typeof req.query.departmentId === "string" ? req.query.departmentId.trim() : "";
  const rows = await prisma.designation.findMany({
    where: {
      organizationId: req.organizationId,
      deletedAt: null,
      ...(departmentId ? { departmentId } : {}),
      ...(search ? { name: { contains: search } } : {}),
    },
    include: roleInclude,
    orderBy: { name: "asc" },
  });
  res.json({ success: true, data: rows.map((row) => serializeJobRole(row)) });
});

jobRoleRouter.get("/options", ...roleRead, async (req: AuthedRequest, res) => {
  const departments = await prisma.department.findMany({
    where: { organizationId: req.organizationId },
    select: { id: true, name: true, status: true },
    orderBy: { name: "asc" },
  });
  res.json({
    success: true,
    data: { departments },
  });
});

jobRoleRouter.get("/:roleId/access", ...roleAccessAdmin, async (req: AuthedRequest, res) => {
  const role = await loadRole(req.organizationId!, String(req.params.roleId));
  if (!role) {
    notFound(res);
    return;
  }
  const permissions = await prisma.designationPermission.findMany({
    where: { designationId: role.id },
  });
  const enabled = await enabledProductModuleIds(req.organizationId!);
  res.json({
    success: true,
    data: {
      jobRole: serializeJobRole(role),
      ...serializeAccessConfig(permissions, undefined, enabled),
    },
  });
});

jobRoleRouter.put("/:roleId/access", ...roleAccessAdmin, async (req: AuthedRequest, res) => {
  const role = await loadRole(req.organizationId!, String(req.params.roleId));
  if (!role) {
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
  const beforeRows = await prisma.designationPermission.findMany({
    where: { designationId: role.id },
  });
  const before = serializeAccessConfig(beforeRows, undefined, enabled);
  const hidden = permissionsOfDisabledModules(enabled);
  const kept = beforeRows.filter((row) => hidden.has(row.permission));
  const grants = [
    ...values.grants.filter((grant) => !hidden.has(grant.permission)),
    ...kept.map((row) => ({ permission: row.permission, scope: row.scope })),
  ];
  try {
    const config = await prisma.$transaction(async (tx) => {
      await tx.designationPermission.deleteMany({ where: { designationId: role.id } });
      if (grants.length) {
        await tx.designationPermission.createMany({
          data: grants.map((grant) => ({
            designationId: role.id,
            permission: grant.permission,
            scope: grant.scope,
          })),
        });
      }
      const updated = await tx.designationPermission.findMany({
        where: { designationId: role.id },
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
        action: "JOB_ROLE_ACCESS_UPDATED",
        entityType: "job_role",
        entityId: role.id,
        ...snapshotDiff(accessSnapshot(before), accessSnapshot(next)),
      });
      return next;
    });
    res.json({
      success: true,
      message: "Job role access updated successfully.",
      data: {
        jobRole: serializeJobRole(role),
        ...config,
      },
    });
  } catch {
    res.status(500).json({ success: false, message: ACCESS_MESSAGES.saveFailed });
  }
});

jobRoleRouter.get("/:roleId", ...roleRead, async (req: AuthedRequest, res) => {
  const role = await loadRole(req.organizationId!, String(req.params.roleId));
  if (!role) {
    notFound(res);
    return;
  }
  res.json({ success: true, data: serializeJobRole(role) });
});

jobRoleRouter.post("/", ...roleWrite, async (req: AuthedRequest, res) => {
  const parsed = validateJobRole(req.body ?? {});
  if (!parsed.values) {
    res.status(400).json({
      success: false,
      message: JOB_ROLE_MESSAGES.fieldsInvalid,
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
      message: JOB_ROLE_MESSAGES.departmentsMissing,
    });
    return;
  }

  const parent = await resolveDepartment(req.organizationId!, parsed.values.departmentId);
  if (!parent.ok) {
    res.status(400).json({
      success: false,
      message: parent.message,
      fields: { [parent.field]: parent.message },
    });
    return;
  }

  if (await nameTaken(req.organizationId!, parent.parentKey, parsed.values.nameKey)) {
    res.status(409).json({
      success: false,
      message: JOB_ROLE_MESSAGES.duplicate,
      fields: { name: JOB_ROLE_MESSAGES.duplicate },
    });
    return;
  }

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.designation.create({
        data: {
          organizationId: req.organizationId!,
          name: parsed.values!.name,
          nameKey: parsed.values!.nameKey,
          parentKey: parent.parentKey,
          departmentId: parent.departmentId,
          createdByUserId: req.user!.id,
          updatedByUserId: req.user!.id,
        },
        include: roleInclude,
      });
      await seedJobRolePermissions(tx, row.id);
      const serialized = serializeJobRole(row);
      await writeAuditLog(tx, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "JOB_ROLE_CREATED",
        entityType: "job_role",
        entityId: row.id,
        ...snapshotDiff({}, jobRoleSnapshot(serialized)),
      });
      return serialized;
    });
    res.status(201).json({
      success: true,
      message: "Job role created successfully.",
      data: saved,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({
        success: false,
        message: JOB_ROLE_MESSAGES.duplicate,
        fields: { name: JOB_ROLE_MESSAGES.duplicate },
      });
      return;
    }
    res.status(500).json({ success: false, message: JOB_ROLE_MESSAGES.serverError });
  }
});

jobRoleRouter.put("/:roleId", ...roleWrite, async (req: AuthedRequest, res) => {
  const role = await loadRole(req.organizationId!, String(req.params.roleId));
  if (!role) {
    notFound(res);
    return;
  }

  const parsed = validateJobRole({ name: req.body?.name });
  if (!parsed.values) {
    res.status(400).json({
      success: false,
      message: JOB_ROLE_MESSAGES.fieldsInvalid,
      fields: parsed.fields,
    });
    return;
  }

  // The department is context only: moving a title between departments changes
  // who inherits its permissions, so it is deliberately not part of this flow.
  const parentKey = jobRoleParentKey(role.departmentId);
  const isActive = typeof req.body?.isActive === "boolean" ? req.body.isActive : role.isActive;

  if (await nameTaken(req.organizationId!, parentKey, parsed.values.nameKey, role.id)) {
    res.status(409).json({
      success: false,
      message: JOB_ROLE_MESSAGES.duplicate,
      fields: { name: JOB_ROLE_MESSAGES.duplicate },
    });
    return;
  }

  if (!isActive && role.isActive) {
    const dependencies = await countJobRoleDependencies(prisma, req.organizationId!, role.id);
    if (dependencies.employees > 0) {
      res.status(409).json({
        success: false,
        code: "job_role_in_use",
        message: JOB_ROLE_MESSAGES.deactivateDependency,
      });
      return;
    }
  }

  try {
    const saved = await prisma.$transaction(async (tx) => {
      const row = await tx.designation.update({
        where: { id: role.id, organizationId: req.organizationId },
        data: {
          name: parsed.values!.name,
          nameKey: parsed.values!.nameKey,
          parentKey,
          isActive,
          updatedByUserId: req.user!.id,
        },
        include: roleInclude,
      });
      const serialized = serializeJobRole(row);
      await writeAuditLog(tx, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "JOB_ROLE_UPDATED",
        entityType: "job_role",
        entityId: row.id,
        ...snapshotDiff(jobRoleSnapshot(serializeJobRole(role)), jobRoleSnapshot(serialized)),
      });
      return serialized;
    });
    res.json({
      success: true,
      message: "Job role updated successfully.",
      data: saved,
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      res.status(409).json({
        success: false,
        message: JOB_ROLE_MESSAGES.duplicate,
        fields: { name: JOB_ROLE_MESSAGES.duplicate },
      });
      return;
    }
    res.status(500).json({ success: false, message: JOB_ROLE_MESSAGES.serverError });
  }
});

jobRoleRouter.delete("/:roleId", ...roleWrite, async (req: AuthedRequest, res) => {
  const role = await loadRole(req.organizationId!, String(req.params.roleId));
  if (!role) {
    notFound(res);
    return;
  }

  const dependencies = await countJobRoleDependencies(prisma, req.organizationId!, role.id);
  if (dependencies.employees > 0) {
    res.status(409).json({
      success: false,
      code: "job_role_in_use",
      message: JOB_ROLE_MESSAGES.dependency,
    });
    return;
  }

  try {
    await prisma.$transaction(async (tx) => {
      // Soft delete: exited employees and audit history keep pointing at this
      // row, and moving parentKey out of the department frees the name again.
      const row = await tx.designation.update({
        where: { id: role.id, organizationId: req.organizationId },
        data: {
          isActive: false,
          deletedAt: new Date(),
          deletedByUserId: req.user!.id,
          parentKey: deletedJobRoleParentKey(role.id),
        },
        include: roleInclude,
      });
      await writeAuditLog(tx, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "JOB_ROLE_REMOVED",
        entityType: "job_role",
        entityId: role.id,
        ...snapshotDiff(
          jobRoleSnapshot(serializeJobRole(role)),
          jobRoleSnapshot(serializeJobRole(row)),
        ),
      });
    });
    res.json({ success: true, message: "Job role removed successfully." });
  } catch {
    res.status(500).json({ success: false, message: JOB_ROLE_MESSAGES.serverError });
  }
});

export default jobRoleRouter;
