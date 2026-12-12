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
