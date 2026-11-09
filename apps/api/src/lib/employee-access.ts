import type { Response } from "express";
import type { AuthedRequest } from "../middleware/auth.js";
import type { AccessScope } from "./access-catalog.js";
import type { Permission } from "./permissions.js";
import { prisma } from "./prisma.js";
import {
  directoryScopeFilter,
  memberInDirectoryScope,
  resolvePermissionScope,
  widerScope,
  type DirectoryMember,
  type DirectoryViewer,
} from "./people-directory-scope.js";

export type { DirectoryMember, DirectoryViewer, AccessScope };

export { directoryScopeFilter, memberInDirectoryScope, resolvePermissionScope, widerScope };

export const loadDirectoryViewer = async (req: AuthedRequest): Promise<DirectoryViewer | null> => {
  if (!req.user || !req.organizationId) {
    return null;
  }

  // A platform entity session is organization-wide even when a narrower membership exists.
  if (req.platformEntityAccessActive) {
    return {
      membershipId: req.membershipId || "",
      userId: req.user.id,
      departmentId: null,
      roleSlug: "org_admin",
      designationId: null,
    };
  }

  if (!req.membershipId) {
    return null;
  }
  const row = await prisma.membership.findUnique({
    where: { id: req.membershipId },
    select: {
      id: true,
      userId: true,
      departmentId: true,
      roleSlug: true,
      designationId: true,
    },
  });
  if (!row) {
    return null;
  }
  return {
    membershipId: row.id,
    userId: row.userId,
    departmentId: row.departmentId,
    roleSlug: row.roleSlug,
    designationId: row.designationId,
  };
};

export const ensureMemberAccessible = async (
  req: AuthedRequest,
  res: Response,
  target:
    | DirectoryMember
    | {
        id: string;
        userId: string;
        departmentId: string | null;
        reportsToMembershipId?: string | null;
      },
  permission: Permission = "people.read",
): Promise<{ viewer: DirectoryViewer; scope: AccessScope } | null> => {
  const member: DirectoryMember = {
    membershipId: "membershipId" in target ? target.membershipId : target.id,
    userId: target.userId,
    departmentId: target.departmentId,
    reportsToMembershipId: target.reportsToMembershipId ?? null,
  };
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) {
    res.status(403).json({ success: false, message: "You do not have access to this entity." });
    return null;
  }
  const scope = await resolvePermissionScope(req.organizationId!, viewer, permission);
  if (!(await memberInDirectoryScope(req.organizationId!, scope, viewer, member))) {
    res.status(403).json({ success: false, message: "You do not have access to this person." });
    return null;
  }
  return { viewer, scope };
};

export const wouldCreateReportsToCycle = async (
  organizationId: string,
  membershipId: string,
  proposedManagerId: string | null,
) => {
  if (!proposedManagerId) {
    return false;
  }
  if (proposedManagerId === membershipId) {
    return true;
  }
  let current: string | null = proposedManagerId;
  const visited = new Set<string>();
  while (current) {
    if (current === membershipId) {
      return true;
    }
    if (visited.has(current)) {
      return true;
    }
    visited.add(current);
    const row: { reportsToMembershipId: string | null } | null = await prisma.membership.findFirst({
      where: { id: current, organizationId },
      select: { reportsToMembershipId: true },
    });
    if (!row) {
      break;
    }
    current = row.reportsToMembershipId;
  }
  return false;
};
