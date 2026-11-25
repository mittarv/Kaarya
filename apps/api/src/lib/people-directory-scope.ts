import {
  DEFAULT_ACCESS_SCOPE,
  defaultScopeForPermission,
  isAccessScope,
  type AccessScope,
} from "./access-catalog.js";
import { isHrAdminTitle, type Permission } from "./permissions.js";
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

const SCOPE_RANK: Record<AccessScope, number> = {
  SELF: 0,
  TEAM: 1,
  DEPARTMENT: 2,
  ENTITY: 3,
  ORGANIZATION: 4,
};

export const widerScope = (left: AccessScope, right: AccessScope): AccessScope =>
  SCOPE_RANK[left] >= SCOPE_RANK[right] ? left : right;

const HR_OPERATIONS_ATTENDANCE_PERMISSIONS: ReadonlySet<Permission> = new Set([
  "attendance.view",
  "attendance.approve",
  "attendance.correct",
  "attendance.export",
]);

const isHrOperationsAttendanceViewer = (roleSlug: string, designationName: string | null) =>
  roleSlug === "hroa" ||
  /\b(?:hroa|hr\s*(?:ops|operations?)(?:\s+(?:associate|administrator|admin|officer|team))?)\b/i.test(
    designationName ?? "",
  );

/**
 * HR Admin (role `hr`, or a job title that matches {@link isHrAdminTitle}) is
 * organization-wide. Other roles take the wider of the job-title scope and the
 * org-role scope. Pass `designationName: null` when the member has no job title.
 */
export const chooseDirectoryPermissionScope = (input: {
  roleSlug: string;
  designationName: string | null;
  designationScope: AccessScope | null;
  roleScope: AccessScope | null;
  fallback: AccessScope;
  permission?: Permission;
}): AccessScope => {
  if (input.roleSlug === "org_admin") return "ORGANIZATION";
  if (input.roleSlug === "hr" || isHrAdminTitle(input.designationName)) return "ORGANIZATION";
  // HR Operations needs the full attendance register for operational work, while
  // keeping its other permissions at their explicitly configured scopes.
  if (
    input.permission &&
    HR_OPERATIONS_ATTENDANCE_PERMISSIONS.has(input.permission) &&
    isHrOperationsAttendanceViewer(input.roleSlug, input.designationName)
  ) {
    return "ORGANIZATION";
  }
  if (input.designationScope && input.roleScope) {
    return widerScope(input.designationScope, input.roleScope);
  }
  if (input.designationScope) return input.designationScope;
  if (input.roleScope) return input.roleScope;
  return input.fallback;
};

export const resolvePermissionScope = async (
  organizationId: string,
  viewer: Pick<DirectoryViewer, "roleSlug" | "designationId">,
  permission: Permission,
): Promise<AccessScope> => {
  if (viewer.roleSlug === "org_admin") return "ORGANIZATION";

  let designationName: string | null = null;
  let designationScope: AccessScope | null = null;
  if (viewer.designationId) {
    const designation = await prisma.designation.findUnique({
      where: { id: viewer.designationId },
      select: {
        name: true,
        permissions: { where: { permission }, select: { scope: true } },
      },
    });
    designationName = designation?.name ?? null;
    const row = designation?.permissions[0];
    if (row?.scope && isAccessScope(row.scope)) {
      designationScope = row.scope;
    }
  }

  const hrScoped = viewer.roleSlug === "hr" || isHrAdminTitle(designationName);
  let roleScope: AccessScope | null = null;
  if (!hrScoped) {
    const role = await prisma.orgRole.findUnique({
      where: { organizationId_slug: { organizationId, slug: viewer.roleSlug } },
      include: { permissions: { where: { permission } } },
    });
    const grant = role?.permissions[0];
    if (grant?.scope && isAccessScope(grant.scope)) {
      roleScope = grant.scope;
    }
  }

  return chooseDirectoryPermissionScope({
    roleSlug: viewer.roleSlug,
    designationName: viewer.designationId ? designationName : null,
    designationScope,
    roleScope,
    fallback: defaultScopeForPermission(permission) || DEFAULT_ACCESS_SCOPE,
    permission,
  });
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
