import {
  DEFAULT_ACCESS_SCOPE,
  LOCKED_PERMISSION_IDS,
  defaultScopeForPermission,
} from "./access-catalog.js";
import type { Permission } from "./permissions.js";
import { PERMISSIONS, PROTECTED_ROLE_SLUG } from "./permissions.js";

export { MEMBER_ROLE_SLUG } from "./permissions.js";
import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

/** Default access for a new job role. */
export const DEFAULT_JOB_ROLE_PERMISSIONS: Permission[] = [
  "people.read",
  "structure.view",
  "leave.view",
  "leave.create",
  "leave.edit",
  "knowledge.view",
  "attendance.view",
  "attendance.create",
  "attendance.edit",
];

export const isOrgAdminRole = (roleSlug: string) => roleSlug === PROTECTED_ROLE_SLUG;

export const seedJobRolePermissions = async (
  tx: Pick<Prisma.TransactionClient, "designationPermission">,
  designationId: string,
) => {
  await tx.designationPermission.createMany({
    data: DEFAULT_JOB_ROLE_PERMISSIONS.map((permission) => ({
      designationId,
      permission,
      scope: defaultScopeForPermission(permission) || DEFAULT_ACCESS_SCOPE,
    })),
  });
};

export const permissionsForMember = async (
  organizationId: string,
  input: {
    roleSlug: string;
    designationId: string | null;
  },
): Promise<Permission[]> => {
  const granted = new Set<string>(LOCKED_PERMISSION_IDS);

  if (isOrgAdminRole(input.roleSlug)) {
    const role = await prisma.orgRole.findUnique({
      where: { organizationId_slug: { organizationId, slug: input.roleSlug } },
      include: { permissions: true },
    });
    for (const row of role?.permissions ?? []) {
      granted.add(row.permission);
    }
    return [...granted].filter((permission) =>
      (PERMISSIONS as readonly string[]).includes(permission),
    ) as Permission[];
  }

  if (input.designationId) {
    const rows = await prisma.designationPermission.findMany({
      where: { designationId: input.designationId },
      select: { permission: true },
    });
    for (const row of rows) {
      granted.add(row.permission);
    }
  }

  return [...granted].filter((permission) =>
    (PERMISSIONS as readonly string[]).includes(permission),
  ) as Permission[];
};
