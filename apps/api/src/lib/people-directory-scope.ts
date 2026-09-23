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
 * All memberships in the viewer's reporting tree (direct and transitive reports).
 * TEAM scope follows the reportsToMembershipId chain per HRMS-40.
 */
export const collectTeamMembershipIds = async (
  organizationId: string,
  rootMembershipId: string,
): Promise<string[]> => {
  if (!rootMembershipId) return [];
  const collected = new Set<string>();
  let frontier = [rootMembershipId];
  while (frontier.length) {
    const children = await prisma.membership.findMany({
      where: {
        organizationId,
        reportsToMembershipId: { in: frontier },
      },
      select: { id: true },
    });
    frontier = [];
    for (const child of children) {
      if (collected.has(child.id)) continue;
      collected.add(child.id);
      frontier.push(child.id);
    }
  }
  return [...collected];
};

/**
 * Tenant-scoped membership filter for directory / people access.
 *
 * After HRMS-59, departments are org-wide (no Department.companyId), so ENTITY
 * cannot be company-scoped and is treated like ORGANIZATION until entity
 * membership is modeled separately.
 */
export const directoryScopeFilter = async (
  organizationId: string,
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
    const teamIds = await collectTeamMembershipIds(organizationId, viewer.membershipId);
    return {
      OR: [{ id: { in: teamIds } }, { userId: viewer.userId }],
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
    if (target.userId === viewer.userId) return true;
    let current = target.reportsToMembershipId;
    const visited = new Set<string>();
    while (current) {
      if (current === viewer.membershipId) return true;
      if (visited.has(current)) break;
      visited.add(current);
      const row = await prisma.membership.findFirst({
        where: { id: current, organizationId },
        select: { reportsToMembershipId: true },
      });
      current = row?.reportsToMembershipId ?? null;
    }
    return false;
  }
  return false;
};
