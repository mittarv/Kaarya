import {
  DEFAULT_ACCESS_SCOPE,
  defaultScopeForPermission,
  LOCKED_PERMISSION_IDS,
} from "./access-catalog.js";
import type { Permission } from "./permissions.js";
import {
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
 * Default access for a new job role — employee self-service:
 * leave request/view, directory + structure read, and company knowledge (#94).
 * Leave stays SELF; other defaults use the access-catalog feature scope
 * (typically ORGANIZATION so People/knowledge are not limited to self).
 */
export const DEFAULT_JOB_ROLE_PERMISSIONS: Permission[] = [
  "leave.view",
  "leave.create",
  "people.read",
  "structure.view",
  "knowledge.view",
  "announcements.view",
];

const scopeForDefaultJobRolePermission = (permission: Permission) =>
  permission === "leave.view" || permission === "leave.create"
    ? "SELF"
    : defaultScopeForPermission(permission) || DEFAULT_ACCESS_SCOPE;

export const isOrgAdminRole = (roleSlug: string) => roleSlug === PROTECTED_ROLE_SLUG;

export const seedJobRolePermissions = async (
  tx: Pick<Prisma.TransactionClient, "designationPermission">,
  designationId: string,
) => {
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
  const granted = new Set<string>(LOCKED_PERMISSION_IDS);

  // Job titles grant access for regular members. System roles such as HR Admin
  // also carry their own permission set, which job-title defaults do not include.
  if (input.roleSlug !== MEMBER_ROLE_SLUG) {
    const role = await prisma.orgRole.findUnique({
      where: { organizationId_slug: { organizationId, slug: input.roleSlug } },
      include: { permissions: true },
    });
    for (const row of role?.permissions ?? []) {
      granted.add(row.permission);
    }
    if (isOrgAdminRole(input.roleSlug)) {
      return [...granted].filter((permission) =>
        (PERMISSIONS as readonly string[]).includes(permission),
      ) as Permission[];
    }
  }

  let designationName: string | null = null;
  if (input.designationId) {
    const designation = await prisma.designation.findUnique({
      where: { id: input.designationId },
      select: { name: true, permissions: { select: { permission: true } } },
    });
    designationName = designation?.name ?? null;
    if (isHrAdminTitle(designation?.name) || input.roleSlug === "hr") {
      const hr = ROLE_TEMPLATES.find((role) => role.slug === "hr");
      for (const permission of hr?.permissions ?? []) {
        granted.add(permission);
      }
    }
    for (const row of designation?.permissions ?? []) {
      granted.add(row.permission);
    }
  } else if (input.roleSlug === "hr") {
    const hr = ROLE_TEMPLATES.find((role) => role.slug === "hr");
    for (const permission of hr?.permissions ?? []) {
      granted.add(permission);
    }
  }

  if (input.roleSlug === "hr" || isHrAdminTitle(designationName)) {
    for (const permission of [
      "dashboard.view",
      "audit.view",
      "audit.export",
      "sensitivity.manage",
      "settings.manage",
      "roles.manage",
      "company.read",
      "company.manage",
    ]) {
      granted.delete(permission);
    }
  }

  return [...granted].filter((permission) =>
    (PERMISSIONS as readonly string[]).includes(permission),
  ) as Permission[];
};
