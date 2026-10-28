import { Router } from "express";
import {
  buildNavigation,
  serializeAccessCatalog,
  trimAccessConfigToCatalog,
} from "../../lib/access-catalog.js";
import { filterEmployeeFacingNavigation } from "../../lib/membership-employment.js";
import { loadAccessStructureContext } from "../../lib/access-structure-context.js";
import { actorDisplayName, snapshotDiff, writeAuditLog } from "../../lib/audit.js";
import { wouldLeaveNoAccessManager } from "../../lib/access-managers.js";
import {
  PROTECTED_ROLE_SLUG,
  SHIPPED_ACCESS_ROLE_SLUGS,
  seedOrgRoles,
  sortAccessRoles,
} from "../../lib/permissions.js";
import { permissionsForMember } from "../../lib/job-role-access.js";
import { prisma } from "../../lib/prisma.js";
import { loadOrgSetupSignals } from "../../lib/org-setup-progress.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import { ACCESS_MESSAGES, validateAccessConfig } from "./access.validation.js";
import { ensureOrgModules } from "../payroll/ensure-org-modules.js";
import {
  accessSnapshot,
  serializeAccessConfig,
  serializeAccessRole,
  serializeMeAccess,
} from "./serialize-access.js";

const accessRouter = Router();
const accessAdmin = [
  requireAuth,
  requirePermission("roles.manage"),
  requireModuleEnabled("access"),
] as const;

const notFound = (res: { status: (code: number) => { json: (body: unknown) => void } }) => {
  res.status(404).json({ success: false, message: ACCESS_MESSAGES.notFound });
};

const enabledProductModuleIds = async (organizationId: string) => {
  await ensureOrgModules(prisma, organizationId);
  // Entities with Organization handbook policies attached need the Policies surface.
  const handbookAttached = await prisma.organizationHandbookPolicy.count({
    where: { organizationId },
  });
  if (handbookAttached > 0) {
    await prisma.organizationModule.upsert({
      where: {
        organizationId_moduleId: { organizationId, moduleId: "knowledge" },
      },
      create: {
        organizationId,
        moduleId: "knowledge",
        enabled: true,
        employeeAccess: true,
      },
      update: { enabled: true },
    });
  }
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

accessRouter.get("/", ...accessAdmin, async (req: AuthedRequest, res) => {
  await seedOrgRoles(prisma, req.organizationId!);
  const search = typeof req.query.search === "string" ? req.query.search.trim() : "";
  const rows = await prisma.orgRole.findMany({
    where: {
      organizationId: req.organizationId,
      slug: { in: [...SHIPPED_ACCESS_ROLE_SLUGS] },
      ...(search ? { name: { contains: search } } : {}),
    },
    orderBy: { name: "asc" },
  });
  const sorted = sortAccessRoles(rows);
  res.json({
    success: true,
    data: sorted.map((row) => serializeAccessRole(row, PROTECTED_ROLE_SLUG)),
  });
});

accessRouter.get("/catalog", ...accessAdmin, async (req: AuthedRequest, res) => {
  const organizationId = req.organizationId!;
  const enabled = await enabledProductModuleIds(organizationId);
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { setupAccessReviewedAt: true },
  });
  if (!org?.setupAccessReviewedAt) {
    const signals = await loadOrgSetupSignals(organizationId);
    if (signals.entityComplete && signals.departmentCount > 0 && signals.jobRoleCount > 0) {
      await prisma.organization.update({
        where: { id: organizationId },
        data: { setupAccessReviewedAt: new Date() },
      });
    }
  }
  res.json({ success: true, data: serializeAccessCatalog(enabled) });
});

accessRouter.get("/structure-context", ...accessAdmin, async (req: AuthedRequest, res) => {
  const data = await loadAccessStructureContext(req.organizationId!);
  res.json({ success: true, data });
});

accessRouter.get("/:roleId/access", ...accessAdmin, async (req: AuthedRequest, res) => {
  await seedOrgRoles(prisma, req.organizationId!);
  const role = await loadRole(req.organizationId!, String(req.params.roleId));
  if (!role || !SHIPPED_ACCESS_ROLE_SLUGS.has(role.slug)) {
    notFound(res);
    return;
  }
  const enabled = await enabledProductModuleIds(req.organizationId!);
  res.json({
    success: true,
    data: {
      role: serializeAccessRole(role, PROTECTED_ROLE_SLUG),
      ...serializeAccessConfig(role.permissions, undefined, enabled),
    },
  });
});

accessRouter.put("/:roleId/access", ...accessAdmin, async (req: AuthedRequest, res) => {
  await seedOrgRoles(prisma, req.organizationId!);
  const role = await loadRole(req.organizationId!, String(req.params.roleId));
  if (!role || !SHIPPED_ACCESS_ROLE_SLUGS.has(role.slug)) {
    notFound(res);
    return;
  }

  const enabled = await enabledProductModuleIds(req.organizationId!);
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

  const values = trimAccessConfigToCatalog(parsed.values, enabled);
  const nextHasManage = values.permissions.includes("roles.manage");
  if (
    await wouldLeaveNoAccessManager(prisma, req.organizationId!, {
      roleSlugHasManage: { slug: role.slug, hasManage: nextHasManage },
    })
  ) {
    res.status(400).json({
      success: false,
      message: ACCESS_MESSAGES.lockout,
      fields: { permissions: ACCESS_MESSAGES.lockout },
    });
    return;
  }

  const before = serializeAccessConfig(role.permissions, undefined, enabled);
  try {
    const saved = await prisma.$transaction(async (tx) => {
      await tx.orgRolePermission.deleteMany({ where: { roleId: role.id } });
      if (values.grants.length) {
        await tx.orgRolePermission.createMany({
          data: values.grants.map((grant) => ({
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
      const config = serializeAccessConfig(
        updated?.permissions ?? values.grants,
        {
          modules: values.modules,
          features: values.features,
        },
        enabled,
      );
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
  const enabled = await enabledProductModuleIds(req.organizationId!);

  if (req.platformEntityAccessActive) {
    const permissions = [...new Set(["space.view", ...(req.permissions || [])])];
    const employed = req.membershipId
      ? Boolean(
          (
            await prisma.membership.findUnique({
              where: { id: req.membershipId },
              select: { isEmployed: true },
            })
          )?.isEmployed,
        )
      : false;
    return serializeMeAccess({
      role: {
        id: "organization_superadmin",
        slug: PROTECTED_ROLE_SLUG,
        name: "Organization Superadmin",
      },
      grants: permissions.map((permission) => ({ permission, scope: "ORGANIZATION" })),
      enabledProductModuleIds: enabled,
      navigation: filterEmployeeFacingNavigation(buildNavigation(permissions, enabled), employed),
    });
  }

  const membership = await prisma.membership.findUnique({
    where: {
      userId_organizationId: {
        userId: req.user!.id,
        organizationId: req.organizationId!,
      },
    },
    include: {
      designation: {
        select: { id: true, name: true },
      },
    },
  });
  const permissionIds = membership
    ? await permissionsForMember(req.organizationId!, {
        roleSlug: membership.roleSlug,
        designationId: membership.designationId,
      })
    : [];
  const grants =
    membership?.roleSlug === PROTECTED_ROLE_SLUG
      ? ((
          await prisma.orgRole.findUnique({
            where: {
              organizationId_slug: {
                organizationId: req.organizationId!,
                slug: membership.roleSlug,
              },
            },
            include: { permissions: true },
          })
        )?.permissions ?? [])
      : membership?.designationId
        ? await prisma.designationPermission.findMany({
            where: { designationId: membership.designationId },
          })
        : [];
  const role =
    membership?.roleSlug === PROTECTED_ROLE_SLUG
      ? await prisma.orgRole.findUnique({
          where: {
            organizationId_slug: {
              organizationId: req.organizationId!,
              slug: PROTECTED_ROLE_SLUG,
            },
          },
        })
      : null;
  const permissions = [...new Set(["space.view", ...permissionIds])];
  const isEmployed = membership ? membership.isEmployed !== false : true;
  return serializeMeAccess({
    role: {
      id: role?.id || membership?.designation?.id || membership?.roleSlug || "member",
      slug: membership?.roleSlug || "member",
      name:
        role?.name ||
        membership?.designation?.name ||
        (membership?.roleSlug === PROTECTED_ROLE_SLUG ? "Admin" : "Team member"),
    },
    grants: grants.length
      ? grants
      : permissions.map((permission) => ({ permission, scope: "ORGANIZATION" })),
    enabledProductModuleIds: enabled,
    navigation: filterEmployeeFacingNavigation(buildNavigation(permissions, enabled), isEmployed),
  });
};

export default accessRouter;
