import { getInstanceColorScheme } from "../../lib/instance-branding.js";
import { orgAdminExists } from "../../lib/instance-identity.js";
import { ALL_INSTANCE_PANELS } from "../../lib/instance-panels.js";
import { signAuthToken } from "../../lib/jwt.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { splitDisplayName, type RelayProfile } from "./relay-token.js";
import { serializeSessionUser } from "./serialize-user.js";

const staffInclude = {
  memberships: {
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
  profile: Pick<RelayProfile, "sub" | "email">,
) => {
  const bySub = await tx.user.findFirst({
    where: { googleSub: profile.sub },
    include: { instanceStaff: true },
  });
  if (bySub) {
    return bySub;
  }
  return await tx.user.findUnique({
    where: { email: profile.email },
    include: { instanceStaff: true },
  });
};

/**
 * Completes Org Admin Google sign-in from a verified relay profile.
 * First Google account to arrive on an empty install becomes the owner.
 * Later sign-ins must match an existing instance admin (by google_sub or email).
 */
export const completeOrgAdminRelayLogin = async (profile: RelayProfile) => {
  const names = splitDisplayName(profile.name, profile.email);

  const claimed = await prisma.$transaction(async (tx) => {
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
          firstName: names.firstName,
          lastName: names.lastName,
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

    if (!account || (!account.isPlatformSuperadmin && !account.instanceStaff)) {
      return {
        ok: false as const,
        status: 403 as const,
        message: "This Google account isn't a recognized admin for this organization.",
      };
    }

    await tx.user.update({
      where: { id: account.id },
      data: {
        googleSub: profile.sub,
        firstName: names.firstName || account.firstName,
        lastName: names.lastName || account.lastName,
        emailVerified: true,
        isPlatformSuperadmin: true,
      },
    });
    if (!account.instanceStaff) {
      await ensureOwnerStaff(tx, account.id);
    }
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
