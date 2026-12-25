import {
  ACCESS_PERMISSIONS,
  DEFAULT_ACCESS_SCOPE,
  defaultScopeForPermission,
  type AccessScope,
} from "./access-catalog.js";
import type { Prisma } from "./prisma.js";

/** Invited employees; effective permissions come from job role, not this role row. */
export const MEMBER_ROLE_SLUG = "member";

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

export const isHrAdminTitle = (name: string | null | undefined) =>
  Boolean(name && /hr\s*admin/i.test(name));

/**
 * Opens the Finance menu (salary structure and reimbursement administration).
 * Own-pay permissions such as `compensation.self.view` are not in this list.
 */
export const FINANCE_ACCESS_PERMISSIONS = [
  "payroll.view",
  "payroll.create",
  "payroll.edit",
  "payroll.delete",
  "payroll.export",
  "form16.view",
  "form16.manage",
  "compensation.view",
  "compensation.assign",
  "compensation.components.manage",
  "compensation.templates.manage",
  "reimbursement.categories.manage",
  "reimbursement.claims.review",
  "reimbursement.claims.finance_approve",
  "reimbursement.disbursement.manage",
  "reimbursement.reports.view",
  "requests.finance.review",
] as const satisfies readonly Permission[];

/**
 * Admin-only grants removed from the HR Admin template and from any member
 * whose role is `hr` or whose job title matches {@link isHrAdminTitle}.
 * Seed deletes these from the org HR role so older rows cannot keep them.
 */
export const HR_ADMIN_EXCLUDED_PERMISSIONS = [
  "dashboard.view",
  "audit.view",
  "audit.export",
  "sensitivity.manage",
  "settings.manage",
  "roles.manage",
  "company.read",
  "company.manage",
] as const satisfies readonly Permission[];

const hrPermissions: Permission[] = [
  "people.read",
  "people.invite",
  "people.bulk_onboard",
  "people.import_history",
  "people.edit",
  "people.move",
  "people.reveal_sensitive",
  "documents.read",
  "documents.upload",
  "documents.delete",
  "documents.verify",
  "structure.view",
  "structure.manage",
  "cost_center.manage",
  "revenue_center.manage",
  "centers.assign",
  "cost_center.reports",
  "revenue_center.reports",
  "leave.view",
  "leave.create",
  "leave.edit",
  "leave.delete",
  "leave.approve",
  "leave.adjust",
  "leave.payroll_exception",
  "leave.export",
  "attendance.view",
  "attendance.create",
  "attendance.edit",
  "attendance.configure",
  "attendance.biometric_manage",
  "attendance.approve",
  "attendance.correct",
  "attendance.upload",
  "attendance.payroll_exception",
  "attendance.export",
  "requests.hr.review",
  "requests.types.manage",
  "policies.configure",
  "knowledge.view",
  "knowledge.upload",
  "knowledge.configure",
  "knowledge.archive",
  "knowledge.compliance",
  "knowledge.remind",
  "knowledge.export",
  "announcements.view",
  "announcements.create",
  "announcements.target",
  "announcements.schedule",
  "announcements.edit",
  "announcements.delete",
  "announcements.stats",
  "exit.view",
  "exit.create_offboarding",
  "exit.acknowledge",
  "exit.manage_pipeline",
  "exit.bypass_offboarding",
  "exit.waive_clearance",
  "exit.configure_fields",
  "rewards.view",
  "rewards.manage",
  "rewards.announce",
  "legal_entity.manage",
  "statutory_scheme.manage",
  "statutory_rate.manage",
  "filing_requirement.manage",
  "filing_status.track",
];

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    slug: "org_admin",
    name: "Admin",
    description: "Entity owner with full access to manage permissions, users, and enabled modules.",
    isSystem: true,
    permissions: ALL_PERMISSIONS,
  },
  {
    slug: "hr",
    name: "HR Admin",
    description:
      "Onboard people, manage structure, and operate leave and attendance for the organization.",
    isSystem: true,
    permissions: hrPermissions,
    scopes: Object.fromEntries(
      hrPermissions.map((permission) => [permission, "ORGANIZATION"]),
    ) as Partial<Record<Permission, AccessScope>>,
  },
  {
    slug: "finance",
    name: "Finance",
    description: "Payroll and company financial records.",
    isSystem: true,
    permissions: [
      "company.read",
      "people.read",
      "people.edit",
      "payroll.view",
      "payroll.create",
      "payroll.edit",
      "payroll.delete",
      "payroll.export",
      "form16.view",
      "form16.manage",
      "compensation.components.manage",
      "compensation.templates.manage",
      "compensation.assign",
      "compensation.view",
      "reimbursement.categories.manage",
      "reimbursement.claims.review",
      "reimbursement.claims.finance_approve",
      "reimbursement.disbursement.manage",
      "reimbursement.reports.view",
      "requests.finance.review",
      "cost_center.reports",
      "revenue_center.reports",
      "legal_entity.manage",
      "statutory_scheme.manage",
      "statutory_rate.manage",
      "filing_requirement.manage",
      "filing_status.track",
    ],
  },
  {
    slug: "manager",
    name: "Manager / Team Lead",
    description: "See people on the team and approve team leave & attendance.",
    isSystem: true,
    permissions: [
      "people.read",
      "leave.view",
      "leave.create",
      "leave.approve",
      "attendance.view",
      "attendance.approve",
      "knowledge.view",
      "announcements.view",
      "exit.view",
      "reimbursement.claims.review",
    ],
    scopes: {
      "leave.view": "TEAM",
      "leave.create": "TEAM",
      "leave.approve": "TEAM",
      "attendance.view": "TEAM",
      "attendance.approve": "TEAM",
      "exit.view": "TEAM",
      "reimbursement.claims.review": "TEAM",
    },
  },
  {
    slug: MEMBER_ROLE_SLUG,
    name: "Employee",
    description:
      "Default employee role with access to My Space, attendance check-in/out, leave, policies, and announcements.",
    isSystem: true,
    permissions: [
      "attendance.view",
      "attendance.create",
      "leave.view",
      "leave.create",
      "knowledge.view",
      "announcements.view",
    ],
  },
];

export const PROTECTED_ROLE_SLUG = "org_admin";

/** Default login role for invited team members (permissions from job role). */
export const DEFAULT_ACCESS_ROLE_SLUG = MEMBER_ROLE_SLUG;

/** System access roles shown in Access. Team members use job-role permissions instead. */
export const SHIPPED_ACCESS_ROLE_SLUGS = new Set<string>(["org_admin"]);

export const shippedAccessRoleSlugs = () =>
  ROLE_TEMPLATES.filter((role) => SHIPPED_ACCESS_ROLE_SLUGS.has(role.slug)).map(
    (role) => role.slug,
  );

export const ACCESS_ROLE_SORT = ["org_admin", "hr", "finance", "manager", "employee"] as const;

export const sortAccessRoles = <T extends { slug: string; name: string }>(rows: T[]) =>
  rows.toSorted((a, b) => {
    const ai = ACCESS_ROLE_SORT.indexOf(a.slug as (typeof ACCESS_ROLE_SORT)[number]);
    const bi = ACCESS_ROLE_SORT.indexOf(b.slug as (typeof ACCESS_ROLE_SORT)[number]);
    return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi) || a.name.localeCompare(b.name);
  });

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
    const role = await tx.orgRole.upsert({
      where: { organizationId_slug: { organizationId, slug: template.slug } },
      create: {
        organizationId,
        slug: template.slug,
        name: template.name,
        description: template.description,
        isSystem: template.isSystem,
      },
      update: template.isSystem
        ? {
            name: template.name,
            description: template.description,
            isSystem: template.isSystem,
          }
        : {},
    });

    if (!template.permissions.length) {
      continue;
    }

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
        skipDuplicates: true,
      });
    }

    if (template.slug === "hr") {
      await tx.orgRolePermission.deleteMany({
        where: {
          roleId: role.id,
          permission: { in: [...HR_ADMIN_EXCLUDED_PERMISSIONS] },
        },
      });
    }

    if (template.scopes) {
      for (const [permission, scope] of Object.entries(template.scopes)) {
        await tx.orgRolePermission.updateMany({
          where: { roleId: role.id, permission, NOT: { scope } },
          data: { scope },
        });
      }
    }
  }
};

export const assignableRoleSlugs = (permissions: string[]) => {
  const shipped = shippedAccessRoleSlugs();
  if (permissions.includes("roles.manage")) {
    return shipped;
  }
  return [];
};
