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
  companyId?: string | null;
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

const viewerCompanyId = async (organizationId: string, departmentId: string | null) => {
  if (!departmentId) {
    return null;
  }
  const department = await prisma.department.findFirst({
    where: { id: departmentId, organizationId },
    select: { companyId: true },
  });
  return department?.companyId ?? null;
};

/**
 * Tenant-scoped membership filter for directory / people access.
 * ENTITY is company-scoped via Department.companyId (no Membership.companyId column).
 */
export const entityScopeWhere = (companyId: string | null): Prisma.MembershipWhereInput =>
  companyId ? { department: { companyId } } : { id: { in: [] } };

export const isSameEntity = (viewerCompanyId: string | null, targetCompanyId: string | null) =>
  Boolean(viewerCompanyId && targetCompanyId && viewerCompanyId === targetCompanyId);

export const directoryScopeFilter = async (
  organizationId: string,
  scope: AccessScope,
  viewer: Pick<DirectoryViewer, "membershipId" | "departmentId" | "userId">,
): Promise<Prisma.MembershipWhereInput | null> => {
  if (scope === "ORGANIZATION") {
    return null;
  }
  if (scope === "ENTITY") {
    return entityScopeWhere(await viewerCompanyId(organizationId, viewer.departmentId));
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
  organizationId: string,
  scope: AccessScope,
  viewer: Pick<DirectoryViewer, "membershipId" | "departmentId" | "userId">,
  target: DirectoryMember,
) => {
  if (scope === "ORGANIZATION") {
    return true;
  }
  if (scope === "ENTITY") {
    const companyId = await viewerCompanyId(organizationId, viewer.departmentId);
    if (target.companyId !== undefined) {
      return isSameEntity(companyId, target.companyId);
    }
    if (!target.departmentId) {
      return false;
    }
    const department = await prisma.department.findFirst({
      where: { id: target.departmentId, organizationId },
      select: { companyId: true },
    });
    return isSameEntity(companyId, department?.companyId ?? null);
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
