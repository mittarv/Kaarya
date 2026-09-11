import {
  DEFAULT_ACCESS_SCOPE,
  defaultScopeForPermission,
  isAccessScope,
  type AccessScope,
} from "./access-catalog.js";
import type { Permission } from "./permissions.js";
import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

export type DirectoryViewer = {
  membershipId: string;
  userId: string;
  departmentId: string | null;
  roleSlug: string;
  designationId: string | null;
};

export type DirectoryMember = {
  membershipId: string;
  userId: string;
  departmentId: string | null;
  reportsToMembershipId: string | null;
};

export const resolvePermissionScope = async (
  organizationId: string,
  viewer: Pick<DirectoryViewer, "roleSlug" | "designationId">,
  permission: Permission,
): Promise<AccessScope> => {
  if (viewer.roleSlug === "org_admin") {
    return "ORGANIZATION";
  }

  if (viewer.designationId) {
    const row = await prisma.designationPermission.findUnique({
      where: {
        designationId_permission: {
          designationId: viewer.designationId,
          permission,
        },
      },
      select: { scope: true },
    });
    if (row?.scope && isAccessScope(row.scope)) {
      return row.scope;
    }
  }

  const role = await prisma.orgRole.findUnique({
    where: { organizationId_slug: { organizationId, slug: viewer.roleSlug } },
    include: { permissions: { where: { permission } } },
  });
  const grant = role?.permissions[0];
  if (grant?.scope && isAccessScope(grant.scope)) {
    return grant.scope;
  }

  return defaultScopeForPermission(permission) || DEFAULT_ACCESS_SCOPE;
};

/**
 * Tenant-scoped membership filter for directory / people access.
 *
 * After HRMS-59, departments are org-wide (no Department.companyId), so ENTITY
 * cannot be company-scoped and is treated like ORGANIZATION until entity
 * membership is modeled separately.
 */
export const directoryScopeFilter = async (
  _organizationId: string,
  scope: AccessScope,
  viewer: Pick<DirectoryViewer, "membershipId" | "departmentId" | "userId">,
): Promise<Prisma.MembershipWhereInput | null> => {
  if (scope === "ORGANIZATION" || scope === "ENTITY") {
    return null;
  }
  if (scope === "SELF") {
    return { userId: viewer.userId };
  }
  if (scope === "DEPARTMENT") {
    if (!viewer.departmentId) {
      return { id: { in: [] } };
    }
    return { departmentId: viewer.departmentId };
  }
  if (scope === "TEAM") {
    return {
      OR: [{ reportsToMembershipId: viewer.membershipId }, { userId: viewer.userId }],
    };
  }
  return null;
};

export const memberInDirectoryScope = async (
  _organizationId: string,
  scope: AccessScope,
  viewer: Pick<DirectoryViewer, "membershipId" | "departmentId" | "userId">,
  target: DirectoryMember,
) => {
  if (scope === "ORGANIZATION" || scope === "ENTITY") {
    return true;
  }
  if (scope === "SELF") {
    return target.userId === viewer.userId;
  }
  if (scope === "DEPARTMENT") {
    return Boolean(viewer.departmentId && viewer.departmentId === target.departmentId);
  }
  if (scope === "TEAM") {
    return target.reportsToMembershipId === viewer.membershipId || target.userId === viewer.userId;
  }
  return false;
};
