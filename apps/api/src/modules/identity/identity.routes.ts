import { Router } from "express";
import { z } from "zod";
import { logger } from "../../lib/logger.js";
import { verifyPassword } from "../../lib/password.js";
import { prisma } from "../../lib/prisma.js";
import { signAuthToken } from "../../lib/jwt.js";
import {
  googleRedirectUri,
  instanceGoogleRedirectUri,
  organizationGoogleRedirectUri,
  hashInviteToken,
  readGoogleState,
  signGoogleState,
} from "../../lib/crypto.js";
import { SIGNUP_MESSAGES } from "./register.validation.js";
import { createRateLimiter } from "../../lib/rate-limit.js";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { parseDraft, provisionMembership } from "../employees/provision.js";
import { exchangeGoogleCode, googleAuthorizeUrl } from "./google.js";
import { completeInstanceGoogle, instanceGoogleStartUrl } from "./instance-google.js";
import { registerAdmin } from "./register.js";
import {
  LOGIN_OTP_MAX_ATTEMPTS,
  LOGIN_OTP_RESEND_MS,
  OTP_MESSAGES,
  createLoginOtpCode,
  hashLoginOtp,
  isLoginOtpCode,
  loginOtpExpiry,
  loginOtpMatches,
  loginOtpResendAt,
  maskEmail,
} from "./login-otp.js";
import { serializeUser } from "./serialize-user.js";
import { organizationStatusMessage } from "../../lib/org-status.js";
import { resolveGoogleCredentials } from "../../lib/google-credentials.js";
import { isInstanceGoogleConfigured } from "../../lib/google-oauth-config.js";
import { getSmtpConfig, sendMail } from "../notifications/mailer.js";

const identityRouter = Router();

const registerLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: SIGNUP_MESSAGES.rateLimited,
});

const otpRequestLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: OTP_MESSAGES.rateLimited,
  code: "otp_rate_limited",
});

const otpVerifyLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: OTP_MESSAGES.rateLimited,
  code: "otp_rate_limited",
});

const userAuthInclude = {
  instanceStaff: { include: { panels: true } },
  memberships: {
    include: { organization: true },
    orderBy: { createdAt: "asc" as const },
  },
};

const isInstanceAccount = (user: {
  isPlatformSuperadmin: boolean;
  instanceStaff?: { id: string } | null;
}) => user.isPlatformSuperadmin || Boolean(user.instanceStaff);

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
    include: userAuthInclude,
  });
};

const loadUserByEmail = async (email: string) => {
  return await prisma.user.findUnique({
    where: { email },
    include: userAuthInclude,
  });
};

const memberAuthPayload = (org: {
  id: string;
  name: string;
  googleLoginEnabled: boolean;
  googleClientId: string | null;
}) => ({
  role: "member" as const,
  organizationId: org.id,
  organizationName: org.name,
  otp: true,
  password: false,
  google: org.googleLoginEnabled,
  googleClientId: org.googleLoginEnabled ? org.googleClientId : null,
});

const signInPayload = (user: NonNullable<Awaited<ReturnType<typeof loadUserWithMemberships>>>) => {
  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
    tokenVersion: user.tokenVersion,
  });
  return { token, user: serializeUser(user) };
};

const blockedOrgMessage = (
  org: { status: Parameters<typeof organizationStatusMessage>[0] } | null,
) => (org ? organizationStatusMessage(org.status) : null);

const resolveEntityLoginContext = async (email: string) => {
  const user = await loadUserByEmail(email);
  if (!user) {
    return { status: 404 as const, message: OTP_MESSAGES.notFound };
  }
  if (isInstanceAccount(user) && user.memberships.length === 0) {
    return { status: 400 as const, message: OTP_MESSAGES.instanceAccount };
  }

  if (user.memberships.length === 0) {
    const pendingInvite = await findOpenInviteForEmail(email);
    if (!pendingInvite) {
      return { status: 404 as const, message: OTP_MESSAGES.notFound };
    }
    const blockedMessage = organizationStatusMessage(pendingInvite.organization.status);
    if (blockedMessage) {
      return { status: 403 as const, message: blockedMessage };
    }
    return { status: 200 as const, user, organization: pendingInvite.organization };
  }

  const organization = user.memberships[0]?.organization;
  const blockedMessage = blockedOrgMessage(organization ?? null);
  if (blockedMessage) {
    return { status: 403 as const, message: blockedMessage };
  }
  if (!organization) {
    return { status: 404 as const, message: OTP_MESSAGES.notFound };
  }
  return { status: 200 as const, user, organization };
};

const completeEntitySession = async (userId: string) => {
  let user = await loadUserWithMemberships(userId);
  if (!user) {
    throw new Error("Account not found after sign-in.");
  }

  if (user.memberships.length === 0) {
    const pendingInvite = await findOpenInviteForEmail(user.email);
    if (pendingInvite) {
      const blockedMessage = organizationStatusMessage(pendingInvite.organization.status);
      if (blockedMessage) {
        return { status: 403 as const, message: blockedMessage };
      }
      await attachPendingInviteMembership(user.id, pendingInvite);
      const reloaded = await loadUserWithMemberships(user.id);
      if (!reloaded) {
        throw new Error("Account not found after attaching pending invite.");
      }
      user = reloaded;
    }
  }

  const org = user.memberships[0]?.organization;
  const blockedMessage = blockedOrgMessage(org ?? null);
  if (blockedMessage) {
    return { status: 403 as const, message: blockedMessage };
  }
  if (!org) {
    return { status: 404 as const, message: OTP_MESSAGES.notFound };
  }

  return { status: 200 as const, data: signInPayload(user) };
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
  res.json({
    success: true,
    data: {
      redirectUri: googleRedirectUri(),
      organizationRedirectUri: organizationGoogleRedirectUri(),
      instanceRedirectUri: instanceGoogleRedirectUri(),
    },
  });
});

identityRouter.post("/methods", async (req, res) => {
  const parsed = z.object({ email: z.string().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Email is required." });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const user = await loadUserByEmail(email);

  if (user && isInstanceAccount(user) && user.memberships.length === 0) {
    const google = await isInstanceGoogleConfigured();
    res.json({
      success: true,
      data: {
        role: "instance",
        password: Boolean(user.passwordHash) && !google,
        otp: false,
        google,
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
      data: memberAuthPayload(membership.organization),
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
        data: memberAuthPayload(pendingInvite.organization),
      });
      return;
    }
  }

  res.status(404).json({
    success: false,
    message: OTP_MESSAGES.notFound,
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

  const user = await loadUserByEmail(parsed.data.email.toLowerCase().trim());

  if (user && !isInstanceAccount(user)) {
    res.status(403).json({
      success: false,
      message: "This account signs in with a one-time code sent to your email.",
    });
    return;
  }

  if (user && isInstanceAccount(user) && (await isInstanceGoogleConfigured())) {
    res.status(403).json({
      success: false,
      message: "Organization administrators sign in with Google at /superadmin.",
    });
    return;
  }

  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    res.status(401).json({ success: false, message: "Invalid email or password." });
    return;
  }

  await prisma.setupState.upsert({
    where: { id: 1 },
    update: { completed: true, completedAt: new Date() },
    create: { id: 1, completed: true, completedAt: new Date() },
  });

  res.json({
    success: true,
    data: signInPayload(user),
  });
});

identityRouter.post("/otp/request", otpRequestLimiter, async (req, res) => {
  const parsed = z.object({ email: z.string().email() }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Email is required." });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const context = await resolveEntityLoginContext(email);
  if (context.status !== 200) {
    res.status(context.status).json({ success: false, message: context.message });
    return;
  }

  const smtp = await getSmtpConfig();
  if (!smtp) {
    res.status(503).json({ success: false, message: OTP_MESSAGES.mailMissing });
    return;
  }

  const latest = await prisma.loginOtp.findFirst({
    where: { email },
    orderBy: { createdAt: "desc" },
  });
  if (latest && latest.createdAt.getTime() + LOGIN_OTP_RESEND_MS > Date.now()) {
    res.status(429).json({
      success: false,
      code: "otp_cooldown",
      message: OTP_MESSAGES.cooldown,
      data: { resendAt: loginOtpResendAt(latest.createdAt) },
    });
    return;
  }

  const code = createLoginOtpCode();
  const expiresAt = loginOtpExpiry();
  const otp = await prisma.$transaction(async (tx) => {
    await tx.loginOtp.deleteMany({ where: { email, consumedAt: null } });
    return await tx.loginOtp.create({
      data: {
        email,
        codeHash: hashLoginOtp(email, code),
        expiresAt,
      },
    });
  });

  try {
    const mailed = await sendMail(email, "loginOtp", {
      code,
      orgName: context.organization.name,
      expiresIn: "10 minutes",
    });
    if (!mailed.sent) {
      await prisma.loginOtp.delete({ where: { id: otp.id } });
      res.status(503).json({ success: false, message: OTP_MESSAGES.mailMissing });
      return;
    }
  } catch (error) {
    await prisma.loginOtp.delete({ where: { id: otp.id } }).catch(() => undefined);
    logger.warn({ err: error, userId: context.user.id }, "Login OTP email failed");
    res.status(503).json({ success: false, message: OTP_MESSAGES.mailFailed });
    return;
  }

  res.json({
    success: true,
    message: OTP_MESSAGES.sent,
    data: {
      email: maskEmail(email),
      expiresAt,
      resendAt: loginOtpResendAt(otp.createdAt),
    },
  });
});

identityRouter.post("/otp/verify", otpVerifyLimiter, async (req, res) => {
  const parsed = z
    .object({
      email: z.string().email(),
      code: z.string().min(1),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Email and code are required." });
    return;
  }

  const email = parsed.data.email.toLowerCase().trim();
  const code = parsed.data.code.trim();
  if (!isLoginOtpCode(code)) {
    res.status(401).json({ success: false, message: OTP_MESSAGES.invalid });
    return;
  }

  const context = await resolveEntityLoginContext(email);
  if (context.status !== 200) {
    res.status(context.status).json({ success: false, message: context.message });
    return;
  }

  const now = new Date();
  const verified = await prisma.$transaction(async (tx) => {
    const otp = await tx.loginOtp.findFirst({
      where: { email, consumedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: "desc" },
    });
    if (!otp) {
      return false;
    }

    const attempts = otp.attemptCount + 1;
    const match = loginOtpMatches(email, code, otp.codeHash);
    await tx.loginOtp.update({
      where: { id: otp.id },
      data: {
        attemptCount: attempts,
        consumedAt: match || attempts >= LOGIN_OTP_MAX_ATTEMPTS ? now : null,
      },
    });
    return match;
  });

  if (!verified) {
    res.status(401).json({ success: false, message: OTP_MESSAGES.invalid });
    return;
  }

  await prisma.user.update({
    where: { id: context.user.id },
    data: { emailVerified: true },
  });

  const session = await completeEntitySession(context.user.id);
  if (session.status !== 200) {
    res.status(session.status).json({ success: false, message: session.message });
    return;
  }

  res.json({
    success: true,
    data: session.data,
  });
});

identityRouter.get("/google/start", async (req, res) => {
  if (req.query.audience === "instance") {
    const url = await instanceGoogleStartUrl();
    if (!url) {
      res.status(400).json({
        success: false,
        message: "Google sign-in is not configured for this organization.",
      });
      return;
    }
    res.json({ success: true, data: { url } });
    return;
  }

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

  const state = signGoogleState({ audience: "org", orgId: org.id, inviteToken });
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

  if (state.audience === "instance") {
    const result = await completeInstanceGoogle(parsed.data.code);
    if (result.status !== 200) {
      res.status(result.status).json({ success: false, message: result.message });
      return;
    }
    res.json({ success: true, data: result.data });
    return;
  }

  if (!state.orgId) {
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

  const existing = await loadUserByEmail(profile.email);

  if (existing && isInstanceAccount(existing) && existing.memberships.length === 0) {
    res.status(403).json({
      success: false,
      message: "Organization administrators sign in with Google at /superadmin.",
    });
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

  res.json({
    success: true,
    data: signInPayload(user),
  });
});

identityRouter.get("/google/instance/start", async (_req, res) => {
  const url = await instanceGoogleStartUrl();
  if (!url) {
    res.status(400).json({
      success: false,
      message: "Google sign-in is not configured for this organization.",
    });
    return;
  }
  res.json({ success: true, data: { url } });
});

identityRouter.post("/google/instance", async (req, res) => {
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
  if (!state || state.audience !== "instance") {
    res.status(400).json({ success: false, message: "Google sign-in expired. Try again." });
    return;
  }
  const result = await completeInstanceGoogle(parsed.data.code);
  if (result.status !== 200) {
    res.status(result.status).json({ success: false, message: result.message });
    return;
  }
  res.json({ success: true, data: result.data });
});

identityRouter.get("/me", requireAuth, async (req: AuthedRequest, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
    include: userAuthInclude,
  });
  if (!user) {
    res.status(404).json({ success: false, message: "Account not found." });
    return;
  }
  res.json({ success: true, data: serializeUser(user) });
});

export default identityRouter;
