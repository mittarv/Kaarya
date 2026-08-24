import type { DataScope } from "../generated/prisma/enums.js";

/**
 * Everything authorization needs about the caller, assembled once per request.
 *
 * `permissions` maps a permission key to every scope granted for it across all
 * of the member's roles. Scopes are deliberately a list rather than a single
 * "widest" value: they do not form a total order, so the query layer ORs the
 * predicates together instead of picking one.
 */
export interface AuthContext {
  userId: string;
  isInstanceAdmin: boolean;
  organizationId?: string;
  memberId?: string;
  permissions: ReadonlyMap<string, readonly DataScope[]>;
}

export function grantedScopes(
  auth: AuthContext,
  permission: string,
): readonly DataScope[] | undefined {
  return auth.permissions.get(permission);
}

export function hasPermission(auth: AuthContext, permission: string): boolean {
  return auth.permissions.has(permission);
}
