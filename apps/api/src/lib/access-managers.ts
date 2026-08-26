import type { Prisma } from "./prisma.js";

type AccessDb = Pick<Prisma.TransactionClient, "orgRolePermission" | "membership" | "invite">;

export type AccessHolder = { id: string; roleSlug: string };

export type AccessManagerChange = {
  roleSlugHasManage?: { slug: string; hasManage: boolean };
  treatMembershipAs?: { id: string; roleSlug: string };
  treatInviteAs?: { id: string; roleSlug: string };
};

export const countHoldersWithManage = (
  holders: AccessHolder[],
  manageSlugs: Set<string>,
  treatAs?: { id: string; roleSlug: string },
) =>
  holders.reduce((count, holder) => {
    const slug = treatAs?.id === holder.id ? treatAs.roleSlug : holder.roleSlug;
    return manageSlugs.has(slug) ? count + 1 : count;
  }, 0);

const manageSlugsFor = async (
  db: AccessDb,
  organizationId: string,
  change?: AccessManagerChange,
) => {
  const rows = await db.orgRolePermission.findMany({
    where: { permission: "roles.manage", role: { organizationId } },
    select: { role: { select: { slug: true } } },
  });
  const slugs = new Set(rows.map((row) => row.role.slug));
  if (change?.roleSlugHasManage) {
    if (change.roleSlugHasManage.hasManage) {
      slugs.add(change.roleSlugHasManage.slug);
    } else {
      slugs.delete(change.roleSlugHasManage.slug);
    }
  }
  return slugs;
};

export const countAccessManagers = async (
  db: AccessDb,
  organizationId: string,
  change?: AccessManagerChange,
) => {
  const manageSlugs = await manageSlugsFor(db, organizationId, change);
  const [members, invites] = await Promise.all([
    db.membership.findMany({
      where: { organizationId, employmentStatus: { not: "exited" } },
      select: { id: true, roleSlug: true },
    }),
    db.invite.findMany({
      where: { organizationId, acceptedAt: null, kind: "EMPLOYEE" },
      select: { id: true, roleSlug: true },
    }),
  ]);

  return (
    countHoldersWithManage(members, manageSlugs, change?.treatMembershipAs) +
    countHoldersWithManage(invites, manageSlugs, change?.treatInviteAs)
  );
};

export const wouldLeaveNoAccessManager = async (
  db: AccessDb,
  organizationId: string,
  change?: AccessManagerChange,
) => (await countAccessManagers(db, organizationId, change)) === 0;
