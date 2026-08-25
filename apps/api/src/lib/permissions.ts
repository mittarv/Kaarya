import type { Prisma } from "./prisma.js";

export const PERMISSIONS = [
  "company.read",
  "company.manage",
  "tools.manage",
  "structure.manage",
  "people.read",
  "people.invite",
  "people.edit",
  "people.tools",
  "roles.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ALL_PERMISSIONS: Permission[] = [...PERMISSIONS];

export type RoleTemplate = {
  slug: string;
  name: string;
  description: string;
  isSystem: boolean;
  permissions: Permission[];
};

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    slug: "org_admin",
    name: "Admin",
    description: "Full access — the organization owner / CEO.",
    isSystem: true,
    permissions: ALL_PERMISSIONS,
  },
  {
    slug: "hr",
    name: "HR",
    description: "Onboard people, edit profiles, assign departments, and grant employee tools.",
    isSystem: true,
    permissions: [
      "people.read",
      "people.invite",
      "people.edit",
      "people.tools",
      "structure.manage",
    ],
  },
  {
    slug: "employee",
    name: "Employee",
    description: "Uses the tools granted to them. Cannot onboard others.",
    isSystem: true,
    permissions: [],
  },
];

export const roleName = (slug: string) =>
  ROLE_TEMPLATES.find((role) => role.slug === slug)?.name || slug;

export const hasPermission = (granted: string[] | undefined, permission: Permission) =>
  Boolean(granted?.includes(permission));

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
    const granted = await tx.orgRolePermission.findMany({
      where: { roleId: role.id },
      select: { permission: true },
    });
    const have = new Set(granted.map((row) => row.permission));
    const missing = template.permissions.filter((permission) => !have.has(permission));
    if (missing.length) {
      await tx.orgRolePermission.createMany({
        data: missing.map((permission) => ({ roleId: role.id, permission })),
      });
    }
  }
};

export const assignableRoleSlugs = (actorRole: string, permissions: string[]) => {
  if (actorRole === "org_admin" || permissions.includes("roles.manage")) {
    return ROLE_TEMPLATES.filter((role) => role.slug !== "org_admin").map((role) => role.slug);
  }
  if (permissions.includes("people.invite")) {
    return ["employee"];
  }
  return [];
};
