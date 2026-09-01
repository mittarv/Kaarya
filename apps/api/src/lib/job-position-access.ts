import {
  DEFAULT_ACCESS_SCOPE,
  LOCKED_PERMISSION_IDS,
  defaultScopeForPermission,
} from "./access-catalog.js";
import type { Permission } from "./permissions.js";
import { MEMBER_ROLE_SLUG, PERMISSIONS, PROTECTED_ROLE_SLUG } from "./permissions.js";

export { MEMBER_ROLE_SLUG };
import type { Prisma } from "./prisma.js";
import { prisma } from "./prisma.js";

/** Default access for a new job position (Plane/Jira employee stories). */
export const DEFAULT_JOB_POSITION_PERMISSIONS: Permission[] = [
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

export const seedJobPositionPermissions = async (
  tx: Pick<Prisma.TransactionClient, "jobPositionPermission">,
  jobPositionId: string,
) => {
  await tx.jobPositionPermission.createMany({
    data: DEFAULT_JOB_POSITION_PERMISSIONS.map((permission) => ({
      jobPositionId,
      permission,
      scope: defaultScopeForPermission(permission) || DEFAULT_ACCESS_SCOPE,
    })),
  });
};

export const resolveMembershipJobPositionId = async (input: {
  jobPositionId: string | null;
  designationId: string | null;
}) => {
  if (input.jobPositionId) {
    return input.jobPositionId;
  }
  if (!input.designationId) {
    return null;
  }
  const designation = await prisma.designation.findUnique({
    where: { id: input.designationId },
    select: { jobPositionId: true },
  });
  return designation?.jobPositionId ?? null;
};

export const permissionsForMember = async (
  organizationId: string,
  input: {
    roleSlug: string;
    jobPositionId: string | null;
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

  const jobPositionId = await resolveMembershipJobPositionId(input);
  if (jobPositionId) {
    const rows = await prisma.jobPositionPermission.findMany({
      where: { jobPositionId },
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
