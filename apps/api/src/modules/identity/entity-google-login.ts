import { env } from "../../config/env.js";
import { hashInviteToken } from "../../lib/crypto.js";
import { activeEmploymentFilter, endedMembershipMessage } from "../../lib/employee-offboard.js";
import { resolveGoogleCredentials } from "../../lib/google-credentials.js";
import { sharedRelayReady } from "../../lib/google-oauth-config.js";
import { organizationStatusMessage } from "../../lib/org-status.js";
import { prisma } from "../../lib/prisma.js";
import { parseDraft, provisionMembership } from "../employees/provision.js";

export const GOOGLE_ENTITY_COOKIE = "hrms_google_entity";

export const googleEntityCookieOptions = () => ({
  httpOnly: true,
  sameSite: "lax" as const,
  secure: env.nodeEnv === "production",
  maxAge: 10 * 60 * 1000,
  path: "/api/auth",
});

export type EntityGoogleProfile = {
  email: string;
  firstName: string;
  lastName: string;
  picture?: string | null;
};

const userAuthInclude = {
  instanceStaff: { include: { panels: true } },
  memberships: {
    where: activeEmploymentFilter(),
    include: { organization: true },
    orderBy: { createdAt: "asc" as const },
  },
};

const isInstanceAccount = (user: {
  isPlatformSuperadmin: boolean;
  instanceStaff?: { id: string } | null;
}) => user.isPlatformSuperadmin || Boolean(user.instanceStaff);

const findOpenInviteForEmail = async (email: string, organizationId?: string) => {
  const normalized = email.toLowerCase().trim();
  return await prisma.invite.findFirst({
    where: {
      email: normalized,
      acceptedAt: null,
      expiresAt: { gt: new Date() },
      ...(organizationId ? { organizationId } : {}),
    },
    include: { organization: true },
    orderBy: { createdAt: "desc" },
  });
};

/**
 * Finishes Google sign-in for one selected entity. Used by own OAuth and by the
 * shared-relay callback, which must carry this entity and invite instead of
 * treating any active membership as success.
 */
export const completeEntityGoogleSignIn = async (input: {
  organizationId: string;
  inviteToken?: string;
  profile: EntityGoogleProfile;
}) => {
  const org = await prisma.organization.findUnique({ where: { id: input.organizationId } });
  if (!org) {
    return { status: 400 as const, message: "Google sign-in expired. Try again." };
  }
  const blockedMessage = organizationStatusMessage(org.status);
  if (blockedMessage) {
    return { status: 403 as const, message: blockedMessage };
  }
  const creds = await resolveGoogleCredentials(org);
  if (!org.googleLoginEnabled || (!creds && !sharedRelayReady())) {
    return { status: 400 as const, message: "Google sign-in is not enabled for this entity." };
  }

  const profile = {
    ...input.profile,
    email: input.profile.email.toLowerCase().trim(),
  };
  const explicitInvite = input.inviteToken
    ? await prisma.invite.findUnique({
        where: { tokenHash: hashInviteToken(input.inviteToken) },
        include: { organization: true },
      })
    : null;

  if (explicitInvite) {
    if (
      explicitInvite.organizationId !== org.id ||
      explicitInvite.acceptedAt ||
      explicitInvite.expiresAt.getTime() < Date.now()
    ) {
      return { status: 400 as const, message: "Invite is invalid or expired." };
    }
    if (explicitInvite.email.toLowerCase() !== profile.email) {
      return {
        status: 403 as const,
        message: `Sign in with ${explicitInvite.email}. Google returned ${profile.email}.`,
      };
    }
  }

  const existing = await prisma.user.findUnique({
    where: { email: profile.email },
    include: userAuthInclude,
  });
  const inSelectedEntity = existing?.memberships.some(
    (membership) => membership.organizationId === org.id,
  );
  const pendingInvite =
    explicitInvite ||
    (existing && !inSelectedEntity ? await findOpenInviteForEmail(profile.email, org.id) : null) ||
    (await findOpenInviteForEmail(profile.email));

  if (
    existing &&
    isInstanceAccount(existing) &&
    existing.memberships.length === 0 &&
    !pendingInvite
  ) {
    return {
      status: 403 as const,
      message: "Platform administrators sign in with Google at /superadmin.",
    };
  }

  if (!existing && !pendingInvite) {
    return {
      status: 404 as const,
      message: "No account for that Google email. Ask your admin for an invite.",
    };
  }

  const userId = await prisma.$transaction(
    async (tx) => {
      const account =
        existing ??
        (await tx.user.create({
          data: {
            email: profile.email,
            passwordHash: null,
            firstName: profile.firstName,
            lastName: profile.lastName,
            avatarUrl: profile.picture,
            emailVerified: true,
          },
        }));

      if (existing && profile.picture) {
        await tx.user.update({
          where: { id: existing.id },
          data: { avatarUrl: profile.picture, emailVerified: true },
        });
      }

      if (pendingInvite) {
        await provisionMembership(tx, {
          userId: account.id,
          organizationId: org.id,
          roleSlug: pendingInvite.roleSlug,
          draft: parseDraft(pendingInvite.draft),
        });
        await tx.invite.update({
          where: { id: pendingInvite.id },
          data: { acceptedAt: new Date() },
        });
      }

      return account.id;
    },
    { timeout: 15000 },
  );

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: userAuthInclude,
  });
  if (!user) {
    throw new Error("Account not found after Google sign-in.");
  }
  const joined = user.memberships.some((membership) => membership.organizationId === org.id);
  if (!joined) {
    const ended = await endedMembershipMessage(user.id, org.id);
    return {
      status: 403 as const,
      message: ended ?? "That Google account is not in this entity.",
    };
  }

  return { status: 200 as const, userId: user.id, organizationId: org.id };
};
