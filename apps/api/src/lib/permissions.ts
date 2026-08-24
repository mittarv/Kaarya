/**
 * The permission registry is the source of truth for what actions exist.
 * Customers compose these into roles; they cannot invent new ones. The seed
 * upserts this list into the `permissions` table on every migration.
 *
 * Route handlers must always guard on a permission key, never on a role name —
 * that is what allows custom roles to be added later without touching call sites.
 */

export const PERMISSION_CATEGORIES = {
  INSTANCE: "instance",
  ORGANIZATION: "organization",
  SETTINGS: "settings",
  ENTITY: "entity",
  PEOPLE: "people",
  ACCESS: "access",
  AUDIT: "audit",
} as const;

export interface PermissionDefinition {
  key: string;
  resource: string;
  action: string;
  label: string;
  category: string;
  /** Sensitive permissions gate individual response fields via the serializer. */
  isSensitive?: boolean;
}

function define(
  resource: string,
  action: string,
  label: string,
  category: string,
  isSensitive = false,
): PermissionDefinition {
  return { key: `${resource}:${action}`, resource, action, label, category, isSensitive };
}

const { INSTANCE, ORGANIZATION, SETTINGS, ENTITY, PEOPLE, ACCESS, AUDIT } = PERMISSION_CATEGORIES;

export const PERMISSIONS: readonly PermissionDefinition[] = [
  // Instance scope. Only ever granted to instance admins, never through an
  // organization role.
  define("instance", "read", "View instance configuration", INSTANCE),
  define("instance", "update", "Change instance configuration", INSTANCE),
  define("organization", "create", "Create organizations", INSTANCE),
  define("organization", "suspend", "Suspend or reactivate organizations", INSTANCE),

  // Organization scope.
  define("organization", "read", "View organization profile", ORGANIZATION),
  define("organization", "update", "Edit organization profile", ORGANIZATION),

  define("email_settings", "read", "View email configuration", SETTINGS),
  define("email_settings", "update", "Change email configuration", SETTINGS, true),
  define("email_settings", "test", "Send a test email", SETTINGS),
  define("auth_settings", "read", "View sign-in configuration", SETTINGS),
  define("auth_settings", "update", "Change sign-in configuration", SETTINGS, true),

  define("entity", "create", "Create legal entities", ENTITY),
  define("entity", "read", "View legal entities", ENTITY),
  define("entity", "update", "Edit legal entities", ENTITY),
  define("entity", "archive", "Archive legal entities", ENTITY),

  define("member", "read", "View members", PEOPLE),
  define("member", "invite", "Invite members", PEOPLE),
  define("member", "update", "Edit members", PEOPLE),
  define("member", "remove", "Remove members", PEOPLE),

  define("role", "read", "View roles and permissions", ACCESS),
  define("role", "create", "Create roles", ACCESS),
  define("role", "update", "Edit roles and their permissions", ACCESS),
  define("role", "delete", "Delete roles", ACCESS),

  define("audit_log", "read", "View the audit log", AUDIT),
] as const;

export const PERMISSION_KEYS = PERMISSIONS.map((p) => p.key);

export type PermissionKey = (typeof PERMISSIONS)[number]["key"];

/**
 * Templates copied into each new organization as real `roles` rows. Copying
 * rather than referencing global roles keeps `UNIQUE(organization_id, key)`
 * free of nullable columns, and means changing a template in a later release
 * never silently alters an existing customer's permissions.
 *
 * `rank` is the privilege-escalation guard: a member may only assign roles
 * ranked at or below their own highest rank.
 */
export interface SystemRoleTemplate {
  key: string;
  name: string;
  description: string;
  rank: number;
  isDefault: boolean;
  /** `"*"` grants every organization-scoped permission. */
  permissions: readonly string[] | "*";
}

const INSTANCE_ONLY_PERMISSIONS = new Set([
  "instance:read",
  "instance:update",
  "organization:create",
  "organization:suspend",
]);

/** Organization roles can never be granted instance-scoped permissions. */
export const ORGANIZATION_PERMISSION_KEYS = PERMISSION_KEYS.filter(
  (key) => !INSTANCE_ONLY_PERMISSIONS.has(key),
);

export const SYSTEM_ROLE_TEMPLATES: readonly SystemRoleTemplate[] = [
  {
    key: "owner",
    name: "Owner",
    description: "Full control of the organization, including access management.",
    rank: 100,
    isDefault: false,
    permissions: "*",
  },
  {
    key: "admin",
    name: "Administrator",
    description: "Manages settings, entities and people, but cannot delete roles.",
    rank: 80,
    isDefault: false,
    permissions: ORGANIZATION_PERMISSION_KEYS.filter((key) => key !== "role:delete"),
  },
  {
    key: "hr_manager",
    name: "HR Manager",
    description: "Manages people and views entity configuration.",
    rank: 60,
    isDefault: false,
    permissions: [
      "organization:read",
      "entity:read",
      "member:read",
      "member:invite",
      "member:update",
      "role:read",
    ],
  },
  {
    key: "member",
    name: "Member",
    description: "Baseline access granted to everyone in the organization.",
    rank: 10,
    isDefault: true,
    permissions: ["organization:read", "entity:read", "member:read"],
  },
] as const;

export function resolveTemplatePermissions(template: SystemRoleTemplate): readonly string[] {
  return template.permissions === "*" ? ORGANIZATION_PERMISSION_KEYS : template.permissions;
}
