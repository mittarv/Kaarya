import { getInstanceColorScheme } from "../../lib/instance-branding.js";
import { instanceGoogleRedirectUri, signGoogleState } from "../../lib/crypto.js";
import { getGoogleOAuthConfig } from "../../lib/google-oauth-config.js";
import { ALL_INSTANCE_PANELS } from "../../lib/instance-panels.js";
import { signAuthToken } from "../../lib/jwt.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { exchangeGoogleCode, googleAuthorizeUrl, type GoogleProfile } from "./google.js";
import { resolveFirstRunGoogleClaim } from "./instance-google-claim.js";
import { serializeSessionUser } from "./serialize-user.js";

const staffInclude = {
  memberships: {
    include: { organization: true },
    orderBy: { createdAt: "asc" as const },
  },
  instanceStaff: { include: { panels: true } },
};

export const instanceGoogleStartUrl = async () => {
  const creds = await getGoogleOAuthConfig();
  if (!creds) {
    return null;
  }
  const setup = await prisma.setupState.findUnique({ where: { id: 1 } });
  if (!setup?.completed && !setup?.ownerEmail) {
    return null;
  }
  const state = signGoogleState({ audience: "instance" });
  return googleAuthorizeUrl(creds.clientId, state, instanceGoogleRedirectUri());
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

export const completeInstanceGoogle = async (code: string) => {
  const creds = await getGoogleOAuthConfig();
  if (!creds) {
    return {
      status: 400 as const,
      message: "Google sign-in is not configured for this organization.",
    };
  }

  let profile: GoogleProfile;
  try {
    profile = await exchangeGoogleCode(
      code,
      creds.clientId,
      creds.clientSecret,
      instanceGoogleRedirectUri(),
    );
  } catch (error) {
    return {
      status: 401 as const,
      message: error instanceof Error ? error.message : "Google sign-in failed.",
    };
  }

  const claimed = await prisma.$transaction(async (tx) => {
    const setup = await tx.setupState.findUnique({ where: { id: 1 } });
    const account = await tx.user.findUnique({
      where: { email: profile.email },
      include: { instanceStaff: true },
    });

    if (!setup?.completed) {
      const decision = resolveFirstRunGoogleClaim({
        ownerEmail: setup?.ownerEmail,
        googleEmail: profile.email,
        existingAccount: Boolean(account),
      });
      if (!decision.ok) {
        return { ok: false as const, status: decision.status, message: decision.message };
      }

      const colorScheme = await getInstanceColorScheme(tx);
      const created = await tx.user.create({
        data: {
          email: profile.email,
          passwordHash: null,
          firstName: profile.firstName,
          lastName: profile.lastName,
          avatarUrl: profile.picture,
          emailVerified: true,
          isPlatformSuperadmin: true,
          colorScheme: colorScheme as Prisma.InputJsonValue,
        },
      });
      await ensureOwnerStaff(tx, created.id);
      await tx.setupState.upsert({
        where: { id: 1 },
        update: { completed: true, completedAt: new Date() },
        create: { id: 1, completed: true, completedAt: new Date() },
      });
      return { ok: true as const, userId: created.id };
    }

    if (!account || (!account.isPlatformSuperadmin && !account.instanceStaff)) {
      return {
        ok: false as const,
        status: 403 as const,
        message: "This Google account is not allowed to manage this organization.",
      };
    }

    await tx.user.update({
      where: { id: account.id },
      data: {
        firstName: profile.firstName || account.firstName,
        lastName: profile.lastName || account.lastName,
        avatarUrl: profile.picture ?? account.avatarUrl,
        emailVerified: true,
        isPlatformSuperadmin: true,
      },
    });
    if (!account.instanceStaff) {
      await ensureOwnerStaff(tx, account.id);
    }
    return { ok: true as const, userId: account.id };
  });

  if (!claimed.ok) {
    return { status: claimed.status, message: claimed.message };
  }

  return { status: 200 as const, data: await issueSession(claimed.userId) };
};

export const placeholderNameFromEmail = (email: string) => {
  const local = email.split("@")[0] || "Member";
  const bits = local.split(/[._-]+/).filter(Boolean);
  const title = (value: string) => value.replace(/^\w/, (char) => char.toUpperCase());
  return {
    firstName: title(bits[0] || "Team"),
    lastName: bits.slice(1).join(" ") || "Member",
  };
};
