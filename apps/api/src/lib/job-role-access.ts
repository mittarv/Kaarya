import {
  DEFAULT_ACCESS_SCOPE,
  defaultScopeForPermission,
  LOCKED_PERMISSION_IDS,
} from "./access-catalog.js";
import type { Permission } from "./permissions.js";
import {
  ALL_PERMISSIONS,
  FINANCE_ACCESS_PERMISSIONS,
  HR_ADMIN_EXCLUDED_PERMISSIONS,
  isHrAdminTitle,
  MEMBER_ROLE_SLUG,
  PERMISSIONS,
  PROTECTED_ROLE_SLUG,
  ROLE_TEMPLATES,
} from "./permissions.js";

export { MEMBER_ROLE_SLUG } from "./permissions.js";
import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

/**
 * Default access for a new job role. All management and operations permissions
 * stay off until an administrator explicitly grants them on the job title.
 */
export const DEFAULT_JOB_ROLE_PERMISSIONS: Permission[] = [];

const scopeForDefaultJobRolePermission = (permission: Permission) =>
  defaultScopeForPermission(permission) || DEFAULT_ACCESS_SCOPE;

export const isOrgAdminRole = (roleSlug: string) => roleSlug === PROTECTED_ROLE_SLUG;

const knownPermissions = (granted: Set<string>): Permission[] =>
  [...granted].filter((permission) =>
    (PERMISSIONS as readonly string[]).includes(permission),
  ) as Permission[];

/**
 * Org admin keeps full platform access. Every other role merges base
 * self-service permissions with role and job-title grants. HR Admin (role `hr`
 * or an HR Admin job title) also receives the HR template, then loses
 * {@link HR_ADMIN_EXCLUDED_PERMISSIONS} even when the title still lists them.
 */
export const combineMemberPermissions = (input: {
  roleSlug: string;
  rolePermissions: readonly string[];
  designationName: string | null;
  designationPermissions: readonly string[];
}): Permission[] => {
  const granted = new Set<string>([
    ...LOCKED_PERMISSION_IDS,
    "people.read",
    "knowledge.view",
    "announcements.view",
  ]);

  if (input.roleSlug !== MEMBER_ROLE_SLUG) {
    for (const permission of input.rolePermissions) granted.add(permission);
    if (isOrgAdminRole(input.roleSlug)) return knownPermissions(granted);
  }

  if (isHrAdminTitle(input.designationName) || input.roleSlug === "hr") {
    const hr = ROLE_TEMPLATES.find((role) => role.slug === "hr");
    for (const permission of hr?.permissions ?? []) granted.add(permission);
  }
  for (const permission of input.designationPermissions) granted.add(permission);

  // An employee keeps finance access only when the job title lists it. Role-row
  // grants and own-pay permissions do not open Finance.
  if (input.roleSlug === MEMBER_ROLE_SLUG) {
    const titled = new Set(input.designationPermissions);
    for (const permission of FINANCE_ACCESS_PERMISSIONS) {
      if (!titled.has(permission)) granted.delete(permission);
    }
  }

  if (input.roleSlug === "hr" || isHrAdminTitle(input.designationName)) {
    for (const permission of HR_ADMIN_EXCLUDED_PERMISSIONS) granted.delete(permission);
  }

  return knownPermissions(granted);
};

export const seedJobRolePermissions = async (
  tx: Pick<Prisma.TransactionClient, "designationPermission">,
  designationId: string,
) => {
  if (DEFAULT_JOB_ROLE_PERMISSIONS.length === 0) return;
  await tx.designationPermission.createMany({
    data: DEFAULT_JOB_ROLE_PERMISSIONS.map((permission) => ({
      designationId,
      permission,
      scope: scopeForDefaultJobRolePermission(permission),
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
  let rolePermissions: string[] = [];
  if (input.roleSlug !== MEMBER_ROLE_SLUG) {
    const role = await prisma.orgRole.findUnique({
      where: { organizationId_slug: { organizationId, slug: input.roleSlug } },
      include: { permissions: true },
    });
    rolePermissions = (role?.permissions ?? []).map((row) => row.permission);
    if (isOrgAdminRole(input.roleSlug)) {
      return combineMemberPermissions({
        roleSlug: input.roleSlug,
        rolePermissions: rolePermissions.length > 0 ? rolePermissions : ALL_PERMISSIONS,
        designationName: null,
        designationPermissions: [],
      });
    }
  }

  let designationName: string | null = null;
  let designationPermissions: string[] = [];
  if (input.designationId) {
    const designation = await prisma.designation.findUnique({
      where: { id: input.designationId },
      select: { name: true, permissions: { select: { permission: true } } },
    });
    designationName = designation?.name ?? null;
    designationPermissions = (designation?.permissions ?? []).map((row) => row.permission);
  }

  return combineMemberPermissions({
    roleSlug: input.roleSlug,
    rolePermissions,
    designationName,
    designationPermissions,
  });
};
