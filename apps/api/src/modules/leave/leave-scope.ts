import { loadDirectoryViewer } from "../../lib/employee-access.js";
import { directoryScopeFilter, resolvePermissionScope } from "../../lib/people-directory-scope.js";
import { prisma } from "../../lib/prisma.js";
import type { AuthedRequest } from "../../middleware/auth.js";

/** Resolve a Leave permission scope exactly as the Leave routes do today. */
export const membershipIdsForLeaveScope = async (
  req: AuthedRequest,
  permission: "leave.view" | "leave.approve" | "leave.adjust" | "leave.edit" | "leave.delete",
) => {
  const viewer = await loadDirectoryViewer(req);
  if (!viewer) return { scope: "SELF" as const, membershipIds: [] as string[] };

  const scope = await resolvePermissionScope(req.organizationId!, viewer, permission);
  const filter = await directoryScopeFilter(req.organizationId!, scope, viewer);
  if (!filter) {
    return { scope, membershipIds: null as string[] | null };
  }
  const rows = await prisma.membership.findMany({
    where: { organizationId: req.organizationId!, ...filter },
    select: { id: true },
  });
  return { scope, membershipIds: rows.map((row) => row.id) };
};

export const LEAVE_TEAM_READ_PERMISSIONS = [
  "leave.view",
  "leave.approve",
  "leave.edit",
  "leave.delete",
] as const;

export const membershipCanApproveLeaveRequest = (args: {
  granted: boolean;
  status: string;
  membershipId: string;
  actorMembershipId: string | null;
  canSelfDecideOwnRequest: boolean;
  approvalMembershipIds: string[] | null;
}) =>
  args.granted &&
  args.status === "pending" &&
  (args.membershipId !== args.actorMembershipId || args.canSelfDecideOwnRequest) &&
  (args.approvalMembershipIds === null || args.approvalMembershipIds.includes(args.membershipId));

/** Union the caller's independently resolved team Leave read scopes. */
export const membershipIdsForLeaveReadScope = async (req: AuthedRequest) => {
  const permissions = LEAVE_TEAM_READ_PERMISSIONS.filter((permission) =>
    req.permissions?.includes(permission),
  );
  if (!permissions.length) return { membershipIds: [] as string[] };

  const scopes = await Promise.all(
    permissions.map((permission) => membershipIdsForLeaveScope(req, permission)),
  );
  if (scopes.some(({ membershipIds }) => membershipIds === null)) {
    return { membershipIds: null as string[] | null };
  }
  return {
    membershipIds: [...new Set(scopes.flatMap(({ membershipIds }) => membershipIds ?? []))],
  };
};
