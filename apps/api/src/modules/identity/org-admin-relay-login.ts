import { activeEmploymentFilter } from "../../lib/employee-offboard.js";
import { getInstanceColorScheme } from "../../lib/instance-branding.js";
import { ensureInstance, orgAdminExists } from "../../lib/instance-identity.js";
import { ALL_INSTANCE_PANELS } from "../../lib/instance-panels.js";
import { signAuthToken } from "../../lib/jwt.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { serializeSessionUser } from "./serialize-user.js";

export type OrgAdminGoogleProfile = {
  sub: string;
  email: string;
  firstName: string;
  lastName: string;
  picture?: string | null;
};

const staffInclude = {
  memberships: {
    where: activeEmploymentFilter(),
    include: { organization: true },
    orderBy: { createdAt: "asc" as const },
  },
  instanceStaff: { include: { panels: true } },
};

const ensureOwnerStaff = async (tx: Prisma.TransactionClient, userId: string) => {
  const staff = await tx.instanceStaff.upsert({
    where: { userId },
    update: { isOwner: true },
    create: { userId, isOwner: true },
  });
  await tx.instanceStaffPanel.deleteMany({ where: { staffId: staff.id } });
  await tx.instanceStaffPanel.createMany({
    data: ALL_INSTANCE_PANELS.map((panel) => ({ staffId: staff.id, panel })),
    skipDuplicates: true,
  });
};

const issueSession = async (userId: string) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: staffInclude,
  });
  if (!user) {
    throw new Error("Account not found after Google sign-in.");
  }
  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
    tokenVersion: user.tokenVersion,
  });
  return { token, user: await serializeSessionUser(user) };
};

const findInstanceAdmin = async (
  tx: Prisma.TransactionClient,
  profile: Pick<OrgAdminGoogleProfile, "sub" | "email">,
) => {
  const bySub = await tx.user.findFirst({
    where: { googleSub: profile.sub },
    include: { instanceStaff: true, memberships: true },
  });
  if (bySub) {
    return bySub;
  }
  return await tx.user.findUnique({
    where: { email: profile.email },
    include: { instanceStaff: true, memberships: true },
  });
};

/** Serialize first-owner claim across concurrent Google completions. */
const lockInstanceRow = async (tx: Prisma.TransactionClient) => {
  await ensureInstance(tx);
  await tx.$queryRaw`SELECT id FROM hrms_ce_instance WHERE singleton = 1 FOR UPDATE`;
};

/**
 * Completes Org Admin Google sign-in (shared relay handoff or own OAuth).
 * First Google account on an empty install becomes the owner.
 * Later sign-ins must already be an instance admin (google_sub or email);
 * UAM-assigned panels/roles are preserved — login does not elevate privileges.
 */
export const completeOrgAdminGoogleLogin = async (profile: OrgAdminGoogleProfile) => {
  const claimed = await prisma.$transaction(async (tx) => {
    await lockInstanceRow(tx);
    const adminExists = await orgAdminExists(tx);
    const account = await findInstanceAdmin(tx, profile);

    if (!adminExists) {
      if (account) {
        return {
          ok: false as const,
          status: 403 as const,
          message: "That Google account already exists and cannot claim this install.",
        };
      }

      const colorScheme = await getInstanceColorScheme(tx);
      const created = await tx.user.create({
        data: {
          email: profile.email,
          passwordHash: null,
          googleSub: profile.sub,
          firstName: profile.firstName,
          lastName: profile.lastName,
          avatarUrl: profile.picture ?? null,
          emailVerified: true,
          isPlatformSuperadmin: true,
          colorScheme: colorScheme as Prisma.InputJsonValue,
        },
      });
      await ensureOwnerStaff(tx, created.id);
      await tx.setupState.upsert({
        where: { id: 1 },
        update: {
          completed: true,
          completedAt: new Date(),
          ownerEmail: profile.email,
        },
        create: {
          id: 1,
          completed: true,
          completedAt: new Date(),
          ownerEmail: profile.email,
        },
      });
      return { ok: true as const, userId: created.id };
    }

    const hasOrgMembership = Array.isArray(account?.memberships) && account.memberships.length > 0;
    if (
      !account ||
      (!account.isPlatformSuperadmin && !account.instanceStaff && !hasOrgMembership)
    ) {
      return {
        ok: false as const,
        status: 403 as const,
        message:
          "This Google account isn't recognized for this organization. Please ask your administrator for an invite, or try with Email OTP.",
      };
    }

    await tx.user.update({
      where: { id: account.id },
      data: {
        googleSub: profile.sub,
        email: profile.email,
        firstName: profile.firstName || account.firstName,
        lastName: profile.lastName || account.lastName,
        avatarUrl: profile.picture ?? account.avatarUrl,
        emailVerified: true,
      },
    });
    await tx.setupState.upsert({
      where: { id: 1 },
      update: { completed: true, completedAt: new Date() },
      create: { id: 1, completed: true, completedAt: new Date() },
    });
    return { ok: true as const, userId: account.id };
  });

  if (!claimed.ok) {
    return { status: claimed.status, message: claimed.message };
  }

  return { status: 200 as const, data: await issueSession(claimed.userId) };
};
