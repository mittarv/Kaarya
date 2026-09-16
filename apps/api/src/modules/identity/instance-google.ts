import { buildColorScheme, DEFAULT_ORG_COLORS } from "../../lib/colors.js";
import { instanceGoogleRedirectUri, signGoogleState } from "../../lib/crypto.js";
import { getGoogleOAuthConfig } from "../../lib/google-oauth-config.js";
import { ALL_INSTANCE_PANELS } from "../../lib/instance-panels.js";
import { signAuthToken } from "../../lib/jwt.js";
import { prisma, type Prisma } from "../../lib/prisma.js";
import { exchangeGoogleCode, googleAuthorizeUrl, type GoogleProfile } from "./google.js";
import { serializeUser } from "./serialize-user.js";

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
  return { token, user: serializeUser(user) };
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

  const userId = await prisma.$transaction(async (tx) => {
    const setup = await tx.setupState.findUnique({ where: { id: 1 } });
    const account = await tx.user.findUnique({
      where: { email: profile.email },
      include: { instanceStaff: true },
    });

    if (!setup?.completed) {
      const created =
        account ??
        (await tx.user.create({
          data: {
            email: profile.email,
            passwordHash: null,
            firstName: profile.firstName,
            lastName: profile.lastName,
            avatarUrl: profile.picture,
            emailVerified: true,
            isPlatformSuperadmin: true,
            colorScheme: buildColorScheme(DEFAULT_ORG_COLORS),
          },
        }));
      await tx.user.update({
        where: { id: created.id },
        data: {
          firstName: profile.firstName,
          lastName: profile.lastName,
          avatarUrl: profile.picture ?? created.avatarUrl,
          emailVerified: true,
          isPlatformSuperadmin: true,
        },
      });
      await ensureOwnerStaff(tx, created.id);
      await tx.setupState.upsert({
        where: { id: 1 },
        update: { completed: true, completedAt: new Date() },
        create: { id: 1, completed: true, completedAt: new Date() },
      });
      return created.id;
    }

    if (!account || (!account.isPlatformSuperadmin && !account.instanceStaff)) {
      return null;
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
    return account.id;
  });

  if (!userId) {
    return {
      status: 403 as const,
      message: "This Google account is not allowed to manage this organization.",
    };
  }

  return { status: 200 as const, data: await issueSession(userId) };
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
