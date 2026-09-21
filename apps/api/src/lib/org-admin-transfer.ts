import { Prisma } from "./prisma.js";
import { createInviteToken, hashInviteToken } from "./crypto.js";
import { writeAuditLog } from "./audit.js";
import { MEMBER_ROLE_SLUG } from "./permissions.js";
import { provisionMembership, nextEmployeeNumber } from "../modules/employees/provision.js";

export const adminUserSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
} as const;

export type AdminUserSnapshot = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
};

export const assertAdminUpdateConfirmation = (input: {
  applyToAll: boolean;
  entityCount: number;
  confirmEntityCount?: number;
  isReplacement: boolean;
  confirmReplaceAdmin?: boolean;
}): string | null => {
  if (input.applyToAll && input.confirmEntityCount !== input.entityCount) {
    return `Applying to all entities requires confirming the entity count (${input.entityCount}).`;
  }
  if ((input.isReplacement || input.applyToAll) && input.confirmReplaceAdmin !== true) {
    return "Confirm replacing the current administrator before continuing.";
  }
  return null;
};

export const cancelPendingAdminInvites = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
) => {
  await tx.invite.deleteMany({
    where: { organizationId, kind: "ORG_ADMIN", acceptedAt: null },
  });
};

export const listOrgAdmins = async (tx: Prisma.TransactionClient, organizationId: string) =>
  tx.membership.findMany({
    where: { organizationId, roleSlug: "org_admin" },
    include: { user: { select: adminUserSelect } },
  });

export const demoteOtherOrgAdmins = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  keepUserId: string,
) => {
  const previous = await tx.membership.findMany({
    where: { organizationId, roleSlug: "org_admin", userId: { not: keepUserId } },
    include: { user: { select: adminUserSelect } },
  });
  if (previous.length) {
    await tx.membership.updateMany({
      where: { id: { in: previous.map((row) => row.id) } },
      // Preserve isEmployed — operator-only admins stay off the roster until onboarded.
      data: { roleSlug: MEMBER_ROLE_SLUG },
    });
  }
  return previous;
};

export const assignExistingAdmin = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
) => {
  const previous = await listOrgAdmins(tx, organizationId);
  await provisionMembership(tx, {
    userId,
    organizationId,
    roleSlug: "org_admin",
  });
  await demoteOtherOrgAdmins(tx, organizationId, userId);
  await cancelPendingAdminInvites(tx, organizationId);
  return previous;
};

export const addExistingAdmin = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
) => {
  await provisionMembership(tx, {
    userId,
    organizationId,
    roleSlug: "org_admin",
  });
};

export const removeOrgAdmin = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
) => {
  const membership = await tx.membership.findFirst({
    where: { organizationId, userId, roleSlug: "org_admin" },
    include: { user: { select: adminUserSelect } },
  });
  if (!membership) {
    return { error: "That person is not an administrator for this entity." };
  }
  const remaining = await tx.membership.count({
    where: { organizationId, roleSlug: "org_admin", userId: { not: userId } },
  });
  if (remaining === 0) {
    return { error: "Keep at least one administrator for this entity." };
  }
  await tx.membership.update({
    where: { id: membership.id },
    // Preserve isEmployed — demotion does not onboard an operator onto the roster.
    data: { roleSlug: MEMBER_ROLE_SLUG },
  });
  if (membership.isEmployed && !membership.employeeNumber) {
    const employeeNumber = await nextEmployeeNumber(tx, organizationId);
    await tx.membership.update({
      where: { id: membership.id },
      data: {
        employeeNumber,
        joinedOn: membership.joinedOn || new Date(),
      },
    });
  }
  return { removed: membership };
};

export const inviteDedicatedAdmin = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; email: string; invitedById: string; addAdmin?: boolean },
) => {
  if (!input.addAdmin) {
    await cancelPendingAdminInvites(tx, input.organizationId);
  }
  const token = createInviteToken();
  await tx.invite.create({
    data: {
      organizationId: input.organizationId,
      email: input.email,
      kind: "ORG_ADMIN",
      roleSlug: "org_admin",
      tokenHash: hashInviteToken(token),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      invitedById: input.invitedById,
      ...(input.addAdmin ? { draft: { addAdmin: true } } : {}),
    },
  });
  return token;
};

const adminLabel = (user: AdminUserSnapshot) =>
  `${user.firstName} ${user.lastName}`.trim() || user.email;

export const writeAdminTransferAudit = async (
  tx: Pick<Prisma.TransactionClient, "auditLog">,
  input: {
    organizationId: string;
    actorUserId: string;
    actorName: string | null;
    previousAdmins: Array<{ user: AdminUserSnapshot }>;
    nextAdmin?: AdminUserSnapshot | null;
    nextAdminEmail?: string;
    applyToAll: boolean;
    affectedOrganizationIds: string[];
    description: string;
  },
) =>
  writeAuditLog(tx, {
    organizationId: input.organizationId,
    actorUserId: input.actorUserId,
    actorName: input.actorName,
    action: "ASSIGN",
    entityType: "membership",
    entityId: input.nextAdmin?.id ?? input.organizationId,
    module: "administration",
    feature: "access_permissions",
    description: input.description,
    changedFields: ["adminUserId"],
    previousValues: {
      admins: input.previousAdmins.map((row) => ({
        userId: row.user.id,
        email: row.user.email,
        name: adminLabel(row.user),
      })),
    },
    updatedValues: input.nextAdmin
      ? {
          userId: input.nextAdmin.id,
          email: input.nextAdmin.email,
          name: adminLabel(input.nextAdmin),
        }
      : {
          email: input.nextAdminEmail,
          pendingInvite: true,
        },
    metadata: {
      applyToAllEntities: input.applyToAll,
      affectedOrganizationIds: input.affectedOrganizationIds,
    },
  });
