import { Router } from "express";
import { buildNavigation, serializeAccessCatalog } from "../../lib/access-catalog.js";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { PROTECTED_ROLE_SLUG, seedOrgRoles } from "../../lib/permissions.js";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { ACCESS_MESSAGES, validateAccessConfig } from "./access.validation.js";
import {
  accessSnapshot,
  serializeAccessConfig,
  serializeAccessRole,
  serializeMeAccess,
} from "./serialize-access.js";

const accessRouter = Router();
const accessAdmin = [requireAuth, requirePermission("roles.manage")] as const;

const notFound = (res: { status: (code: number) => { json: (body: unknown) => void } }) => {
  res.status(404).json({ success: false, message: ACCESS_MESSAGES.notFound });
};

const enabledProductModuleIds = async (organizationId: string) => {
  const rows = await prisma.organizationModule.findMany({
    where: { organizationId, enabled: true },
    select: { moduleId: true },
  });
  return rows.map((row) => row.moduleId);
};

const loadRole = (organizationId: string, roleId: string) =>
  prisma.orgRole.findFirst({
    where: { id: roleId, organizationId },
    include: { permissions: true },
  });

const otherRoleHasAccessManage = async (organizationId: string, excludeRoleId: string) => {
  const count = await prisma.orgRolePermission.count({
    where: {
      permission: "roles.manage",
      role: { organizationId, id: { not: excludeRoleId } },
    },
  });
  return count > 0;
};

accessRouter.get("/", ...accessAdmin, async (req: AuthedRequest, res) => {
  await seedOrgRoles(prisma, req.organizationId!);
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const rows = await prisma.orgRole.findMany({
    where: {
      organizationId: req.organizationId,
      ...(search ? { name: { contains: search } } : {}),
    },
    orderBy: { name: "asc" },
  });
  const order = ["org_admin", "hr", "finance", "manager", "employee"];
  const sorted = rows.toSorted((a, b) => {
    const ai = order.indexOf(a.slug);
    const bi = order.indexOf(b.slug);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi) || a.name.localeCompare(b.name);
  });
  res.json({
    success: true,
    data: sorted.map((row) => serializeAccessRole(row, PROTECTED_ROLE_SLUG)),
  });
});

accessRouter.get("/catalog", ...accessAdmin, async (req: AuthedRequest, res) => {
  const enabled = await enabledProductModuleIds(req.organizationId!);
  res.json({ success: true, data: serializeAccessCatalog(enabled) });
});

accessRouter.get("/:roleId/access", ...accessAdmin, async (req: AuthedRequest, res) => {
  await seedOrgRoles(prisma, req.organizationId!);
  const role = await loadRole(req.organizationId!, String(req.params.roleId));
  if (!role) {
    notFound(res);
    return;
  }
  res.json({
    success: true,
    data: {
      role: serializeAccessRole(role, PROTECTED_ROLE_SLUG),
      ...serializeAccessConfig(role.permissions),
    },
  });
});

accessRouter.put("/:roleId/access", ...accessAdmin, async (req: AuthedRequest, res) => {
  await seedOrgRoles(prisma, req.organizationId!);
  const role = await loadRole(req.organizationId!, String(req.params.roleId));
  if (!role) {
    notFound(res);
    return;
  }

  const parsed = validateAccessConfig(req.body ?? {}, {
    requireRolesManage: role.slug === PROTECTED_ROLE_SLUG,
  });
  if (!parsed.values) {
    res.status(400).json({
      success: false,
      message: ACCESS_MESSAGES.fieldsInvalid,
      fields: parsed.fields,
    });
    return;
  }

  const nextHasManage = parsed.values.permissions.includes("roles.manage");
  if (!nextHasManage && !(await otherRoleHasAccessManage(req.organizationId!, role.id))) {
    res.status(400).json({
      success: false,
      message: ACCESS_MESSAGES.lockout,
      fields: { permissions: ACCESS_MESSAGES.lockout },
    });
    return;
  }

  const before = serializeAccessConfig(role.permissions);
  try {
    const saved = await prisma.$transaction(async (tx) => {
      await tx.orgRolePermission.deleteMany({ where: { roleId: role.id } });
      if (parsed.values!.grants.length) {
        await tx.orgRolePermission.createMany({
          data: parsed.values!.grants.map((grant) => ({
            roleId: role.id,
            permission: grant.permission,
            scope: grant.scope,
          })),
        });
      }
      const updated = await tx.orgRole.findFirst({
        where: { id: role.id, organizationId: req.organizationId },
        include: { permissions: true },
      });
      const config = serializeAccessConfig(updated?.permissions ?? parsed.values!.grants, {
        modules: parsed.values!.modules,
        features: parsed.values!.features,
      });
      await writeAuditLog(tx, {
        organizationId: req.organizationId!,
        actorUserId: req.user!.id,
        actorName: actorDisplayName(req.user),
        action: "ACCESS_ROLE_UPDATED",
        entityType: "access_role",
        entityId: role.id,
        ...snapshotDiff(accessSnapshot(before), accessSnapshot(config)),
      });
      return { role: updated ?? role, config };
    });
    res.json({
      success: true,
      message: "Access configuration updated successfully.",
      data: {
        role: serializeAccessRole(saved.role, PROTECTED_ROLE_SLUG),
        ...saved.config,
      },
    });
  } catch {
    res.status(500).json({ success: false, message: ACCESS_MESSAGES.saveFailed });
  }
});

export const currentAccess = async (req: AuthedRequest) => {
  await seedOrgRoles(prisma, req.organizationId!);
  const role = await prisma.orgRole.findUnique({
    where: {
      organizationId_slug: {
        organizationId: req.organizationId!,
        slug: req.membershipRole || "employee",
      },
    },
    include: { permissions: true },
  });
  const enabled = await enabledProductModuleIds(req.organizationId!);
  const grants = role?.permissions ?? [];
  const permissions = [
    ...new Set(["space.view", ...(req.permissions || []), ...grants.map((row) => row.permission)]),
  ];
  return serializeMeAccess({
    role: {
      id: role?.id || req.membershipRole || "employee",
      slug: role?.slug || req.membershipRole || "employee",
      name: role?.name || "Employee",
    },
    grants: grants.length
      ? grants
      : permissions.map((permission) => ({ permission, scope: "ORGANIZATION" })),
    enabledProductModuleIds: enabled,
    navigation: buildNavigation(permissions, enabled),
  });
};

export default accessRouter;
