import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { verifyPassword } from "../../lib/password.js";
import { signAuthToken } from "../../lib/jwt.js";
import {
  googleRedirectUri,
  hashInviteToken,
  readGoogleState,
  signGoogleState,
} from "../../lib/crypto.js";
import { SIGNUP_MESSAGES } from "./register.validation.js";
import { createRateLimiter } from "../../lib/rate-limit.js";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { parseDraft, provisionMembership } from "../employees/provision.js";
import { exchangeGoogleCode, googleAuthorizeUrl } from "./google.js";
import { registerAdmin } from "./register.js";
import { serializeUser } from "./serialize-user.js";
import { organizationStatusMessage } from "../../lib/org-status.js";
import { resolveGoogleCredentials } from "../../lib/google-credentials.js";

const identityRouter = Router();

const registerLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: SIGNUP_MESSAGES.rateLimited,
});

const findOpenInviteForEmail = async (email: string, organizationId?: string) => {
  return await prisma.invite.findFirst({
    where: {
      email,
      acceptedAt: null,
      expiresAt: { gt: new Date() },
      ...(organizationId ? { organizationId } : {}),
    },
    include: { organization: true },
    orderBy: { createdAt: "desc" },
  });
};

const attachPendingInviteMembership = async (
  userId: string,
  invite: Awaited<ReturnType<typeof findOpenInviteForEmail>>,
) => {
  if (!invite) return;

  await prisma.$transaction(
    async (tx) => {
      await provisionMembership(tx, {
        userId,
        organizationId: invite.organizationId,
        roleSlug: invite.roleSlug,
        draft: parseDraft(invite.draft),
      });

      await tx.invite.update({
        where: { id: invite.id },
        data: { acceptedAt: new Date() },
      });
    },
    { timeout: 15000 },
  );
};

const loadUserWithMemberships = async (userId: string) => {
  return await prisma.user.findUnique({
    where: { id: userId },
    include: {
      memberships: {
        include: { organization: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });
};

identityRouter.post("/register", registerLimiter, async (req, res, next) => {
  try {
    const result = await registerAdmin(req.body);
    if ("status" in result) {
      res.status(result.status).json({
        success: false,
        code: result.code,
        message: result.message,
        field: result.field,
      });
      return;
    }
    res.status(201).json({ success: true, data: result });
  } catch (error) {
    next(error);
  }
});

identityRouter.get("/google/redirect-uri", (_req, res) => {
  res.json({ success: true, data: { redirectUri: googleRedirectUri() } });
});

identityRouter.post("/methods", async (req, res) => {
  const parsed = z.object({ email: z.string().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Email is required." });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const user = await prisma.user.findUnique({
    where: { email },
    include: {
      memberships: {
        include: { organization: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (user?.isPlatformSuperadmin) {
    res.json({
      success: true,
      data: {
        role: "instance",
        password: true,
        google: false,
      },
    });
    return;
  }

  const membership = user?.memberships[0];
  if (membership) {
    const blockedMessage = organizationStatusMessage(membership.organization.status);
    if (blockedMessage) {
      res.status(403).json({ success: false, message: blockedMessage });
      return;
    }
    res.json({
      success: true,
      data: {
        role: "member",
        organizationId: membership.organization.id,
        organizationName: membership.organization.name,
        password: membership.organization.passwordLoginEnabled,
        google: membership.organization.googleLoginEnabled,
        googleClientId: membership.organization.googleLoginEnabled
          ? membership.organization.googleClientId
          : null,
      },
    });
    return;
  }

  if (user) {
    const pendingInvite = await findOpenInviteForEmail(email);
    if (pendingInvite) {
      const blockedMessage = organizationStatusMessage(pendingInvite.organization.status);
      if (blockedMessage) {
        res.status(403).json({ success: false, message: blockedMessage });
        return;
      }
      res.json({
        success: true,
        data: {
          role: "member",
          organizationId: pendingInvite.organization.id,
          organizationName: pendingInvite.organization.name,
          password: pendingInvite.organization.passwordLoginEnabled,
          google: pendingInvite.organization.googleLoginEnabled,
          googleClientId: pendingInvite.organization.googleLoginEnabled
            ? pendingInvite.organization.googleClientId
            : null,
        },
      });
      return;
    }
  }

  res.status(404).json({
    success: false,
    message: "No account for that email. Use an invite link if you were invited.",
  });
});

identityRouter.post("/login", async (req, res) => {
  const parsed = z
    .object({
      email: z.string().email(),
      password: z.string().min(1),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Email and password are required." });
    return;
  }

  let user = await prisma.user.findUnique({
    where: { email: parsed.data.email.toLowerCase().trim() },
    include: {
      memberships: {
        include: { organization: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    res.status(401).json({ success: false, message: "Invalid email or password." });
    return;
  }

  if (!user.isPlatformSuperadmin && user.memberships.length === 0) {
    const pendingInvite = await findOpenInviteForEmail(user.email);
    if (pendingInvite) {
      const blockedMessage = organizationStatusMessage(pendingInvite.organization.status);
      if (blockedMessage) {
        res.status(403).json({ success: false, message: blockedMessage });
        return;
      }
      if (!pendingInvite.organization.passwordLoginEnabled) {
        res.status(403).json({
          success: false,
          message: "This organization signs in with Google only.",
        });
        return;
      }
      await attachPendingInviteMembership(user.id, pendingInvite);
      const reloaded = await loadUserWithMemberships(user.id);
      if (!reloaded) {
        throw new Error("Account not found after attaching pending invite.");
      }
      user = reloaded;
    }
  }

  if (!user.isPlatformSuperadmin) {
    const org = user.memberships[0]?.organization;
    const blockedMessage = org ? organizationStatusMessage(org.status) : null;
    if (blockedMessage) {
      res.status(403).json({ success: false, message: blockedMessage });
      return;
    }
    if (!org?.passwordLoginEnabled) {
      res.status(403).json({
        success: false,
        message: "This organization signs in with Google only.",
      });
      return;
    }
  }

  if (user.isPlatformSuperadmin) {
    await prisma.setupState.upsert({
      where: { id: 1 },
      update: { completed: true, completedAt: new Date() },
      create: { id: 1, completed: true, completedAt: new Date() },
    });
  }

  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
  });

  res.json({
    success: true,
    data: {
      token,
      user: serializeUser(user),
    },
  });
});

identityRouter.get("/google/start", async (req, res) => {
  const organizationId =
    typeof req.query.organizationId === "string" ? req.query.organizationId : "";
  const inviteToken = typeof req.query.inviteToken === "string" ? req.query.inviteToken : undefined;
  const org = await prisma.organization.findUnique({ where: { id: organizationId } });
  const googleCreds = org ? await resolveGoogleCredentials(org) : null;
  if (!org?.googleLoginEnabled || !googleCreds) {
    res
      .status(400)
      .json({ success: false, message: "Google sign-in is not enabled for this organization." });
    return;
  }
  const blockedMessage = organizationStatusMessage(org.status);
  if (blockedMessage) {
    res.status(403).json({ success: false, message: blockedMessage });
    return;
  }

  const state = signGoogleState({ orgId: org.id, inviteToken });
  res.json({
    success: true,
    data: { url: googleAuthorizeUrl(googleCreds.clientId, state) },
  });
});

identityRouter.post("/google", async (req, res) => {
  const parsed = z
    .object({
      code: z.string().min(1),
      state: z.string().min(1),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Google sign-in did not finish." });
    return;
  }

  const state = readGoogleState(parsed.data.state);
  if (!state) {
    res.status(400).json({ success: false, message: "Google sign-in expired. Try again." });
    return;
  }

  const org = await prisma.organization.findUnique({ where: { id: state.orgId } });
  const googleCreds = org ? await resolveGoogleCredentials(org) : null;
  if (!org?.googleLoginEnabled || !googleCreds) {
    res
      .status(400)
      .json({ success: false, message: "Google sign-in is not enabled for this organization." });
    return;
  }
  const blockedMessage = organizationStatusMessage(org.status);
  if (blockedMessage) {
    res.status(403).json({ success: false, message: blockedMessage });
    return;
  }

  let profile;
  try {
    profile = await exchangeGoogleCode(
      parsed.data.code,
      googleCreds.clientId,
      googleCreds.clientSecretCipher,
    );
  } catch (error) {
    res.status(401).json({
      success: false,
      message: error instanceof Error ? error.message : "Google sign-in failed.",
    });
    return;
  }

  const explicitInvite = state.inviteToken
    ? await prisma.invite.findUnique({
        where: { tokenHash: hashInviteToken(state.inviteToken) },
        include: { organization: true },
      })
    : null;

  if (explicitInvite) {
    if (
      explicitInvite.organizationId !== org.id ||
      explicitInvite.acceptedAt ||
      explicitInvite.expiresAt.getTime() < Date.now()
    ) {
      res.status(400).json({ success: false, message: "Invite is invalid or expired." });
      return;
    }
    if (explicitInvite.email.toLowerCase() !== profile.email) {
      res.status(403).json({
        success: false,
        message: `Sign in with ${explicitInvite.email}. Google returned ${profile.email}.`,
      });
      return;
    }
  }

  const existing = await prisma.user.findUnique({
    where: { email: profile.email },
    include: { memberships: { include: { organization: true } } },
  });

  if (existing?.isPlatformSuperadmin) {
    res
      .status(403)
      .json({ success: false, message: "Instance admin signs in with email and password only." });
    return;
  }

  const pendingInvite =
    explicitInvite ||
    (existing && !existing.memberships.some((membership) => membership.organizationId === org.id)
      ? await findOpenInviteForEmail(profile.email, org.id)
      : null);

  if (!existing && !pendingInvite) {
    res.status(404).json({
      success: false,
      message: "No account for that Google email. Ask your admin for an invite.",
    });
    return;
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
          },
        }));

      if (existing && profile.picture) {
        await tx.user.update({
          where: { id: existing.id },
          data: { avatarUrl: profile.picture },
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

  const user = await loadUserWithMemberships(userId);
  if (!user) {
    throw new Error("Account not found after Google sign-in.");
  }

  const inOrg = user.memberships.some((membership) => membership.organizationId === org.id);
  if (!inOrg) {
    res
      .status(403)
      .json({ success: false, message: "That Google account is not in this organization." });
    return;
  }

  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
  });

  res.json({
    success: true,
    data: {
      token,
      user: serializeUser(user),
    },
  });
});

identityRouter.get("/me", requireAuth, async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
    include: {
      memberships: { include: { organization: true } },
    },
  });
  if (!user) {
    res.status(404).json({ success: false, message: "Account not found." });
    return;
  }
  res.json({ success: true, data: serializeUser(user) });
});

export default identityRouter;
