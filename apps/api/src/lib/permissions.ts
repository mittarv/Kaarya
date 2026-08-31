import {
  ACCESS_PERMISSIONS,
  DEFAULT_ACCESS_SCOPE,
  defaultScopeForPermission,
  type AccessScope,
} from "./access-catalog.js";
import type { Prisma } from "./prisma.js";

export const PERMISSIONS = ACCESS_PERMISSIONS.map((row) => row.id);

export type Permission = (typeof PERMISSIONS)[number];

export const ALL_PERMISSIONS: Permission[] = [...PERMISSIONS];

export type RoleTemplate = {
  slug: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: Permission[];
  scopes?: Partial<Record<Permission, AccessScope>>;
};

const hrPermissions: Permission[] = [
  "dashboard.view",
  "people.read",
  "people.invite",
  "people.edit",
  "structure.manage",
  "leave.view",
  "leave.create",
  "leave.edit",
  "leave.approve",
  "leave.export",
  "attendance.view",
  "knowledge.view",
  "audit.view",
  "audit.export",
];

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    slug: "org_admin",
    name: "Admin",
    description: "Organization owner. Can configure access and every enabled module.",
    isSystem: true,
    permissions: ALL_PERMISSIONS,
  },
  {
    slug: "hr",
    name: "HR",
    description: "Onboard people, manage structure, and operate leave for the organization.",
    isSystem: true,
    permissions: hrPermissions,
  },
  {
    slug: "finance",
    name: "Finance",
    description: "Payroll and company financial records.",
    isSystem: true,
    permissions: [
      "company.read",
      "payroll.view",
      "payroll.create",
      "payroll.edit",
      "payroll.delete",
      "payroll.export",
    ],
  },
  {
    slug: "manager",
    name: "Manager / Team Lead",
    description: "See people on the team and approve team leave.",
    isSystem: true,
    permissions: ["people.read", "leave.view", "leave.approve", "attendance.view"],
    scopes: {
      "leave.view": "TEAM",
      "leave.approve": "TEAM",
      "attendance.view": "TEAM",
    },
  },
  {
    slug: "employee",
    name: "Employee",
    description: "Uses My Space and features granted under Access.",
    isSystem: true,
    permissions: [],
  },
];

export const PROTECTED_ROLE_SLUG = "org_admin";

export const roleName = (slug: string) =>
  ROLE_TEMPLATES.find((role) => role.slug === slug)?.name || slug;

export const hasPermission = (granted: string[] | undefined, permission: Permission) =>
  Boolean(granted?.includes(permission));

export const knownPermission = (value: string): value is Permission =>
  (PERMISSIONS as readonly string[]).includes(value);

const seedScope = (template: RoleTemplate, permission: Permission): AccessScope =>
  template.scopes?.[permission] || defaultScopeForPermission(permission) || DEFAULT_ACCESS_SCOPE;

export const seedOrgRoles = async (
  tx: Pick<Prisma.TransactionClient, "orgRole" | "orgRolePermission">,
  organizationId: string,
) => {
  for (const template of ROLE_TEMPLATES) {
    const existing = await tx.orgRole.findUnique({
      where: { organizationId_slug: { organizationId, slug: template.slug } },
    });
    const role =
      existing ??
      (await tx.orgRole.create({
        data: {
          organizationId,
          slug: template.slug,
          name: template.name,
          description: template.description,
          isSystem: template.isSystem,
        },
      }));

    if (
      existing &&
      (existing.name !== template.name || existing.description !== template.description)
    ) {
      await tx.orgRole.update({
        where: { id: role.id },
        data: { name: template.name, description: template.description },
      });
    }

    if (!existing && template.permissions.length) {
      await tx.orgRolePermission.createMany({
        data: template.permissions.map((permission) => ({
          roleId: role.id,
          permission,
          scope: seedScope(template, permission),
        })),
      });
      continue;
    }

    if (existing && template.isSystem && template.permissions.length) {
      const current = await tx.orgRolePermission.findMany({ where: { roleId: role.id } });
      const have = new Set(current.map((row) => row.permission));
      const missing = template.permissions.filter((permission) => !have.has(permission));
      if (missing.length) {
        await tx.orgRolePermission.createMany({
          data: missing.map((permission) => ({
            roleId: role.id,
            permission,
            scope: seedScope(template, permission),
          })),
        });
      }
    }
  }
};

export const assignableRoleSlugs = (permissions: string[]) => {
  if (permissions.includes("roles.manage")) {
    return ROLE_TEMPLATES.map((role) => role.slug);
  }
  if (permissions.includes("people.invite")) {
    return ["employee"];
  }
  return [];
};
