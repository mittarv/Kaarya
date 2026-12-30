import { Router } from "express";
import { z } from "zod";
import { consumeJti } from "../../lib/jti-store.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import { signAuthToken, verifyPlatformEnterToken } from "../../lib/jwt.js";
import {
  googleRedirectUri,
  instanceGoogleRedirectUri,
  organizationGoogleRedirectUri,
  readGoogleState,
  signGoogleState,
} from "../../lib/crypto.js";
import { getInstanceColorScheme } from "../../lib/instance-branding.js";
import {
  ALL_INSTANCE_PANELS,
  canEnterEntityAsSuperadmin,
  panelsForStaff,
} from "../../lib/instance-panels.js";
import { createRateLimiter } from "../../lib/rate-limit.js";
import { requireAuth, type AuthedRequest } from "../../middleware/auth.js";
import { serializeSyntheticPlatformMembership } from "../../lib/platform-entity-access.js";
import { organizationStatusMessage } from "../../lib/org-status.js";
import { activeEmploymentFilter, endedMembershipMessage } from "../../lib/employee-offboard.js";
import { resolveGoogleCredentials } from "../../lib/google-credentials.js";
import { sharedRelayReady } from "../../lib/google-oauth-config.js";
import { missingSmtpMessage, sendMail } from "../notifications/mailer.js";
import { getGoogleOAuthMode } from "../../lib/instance-identity.js";
import { parseDraft, provisionMembership } from "../employees/provision.js";
import {
  completeEntityGoogleSignIn,
  GOOGLE_ENTITY_COOKIE,
  googleEntityCookieOptions,
} from "./entity-google-login.js";
import { exchangeGoogleCode, googleAuthorizeUrl } from "./google.js";
import {
  completeInstanceGoogle,
  instanceGoogleStartUrl,
  isOrgAdminGoogleAvailable,
} from "./instance-google.js";
import { completeOrgAdminGoogleLogin } from "./org-admin-relay-login.js";
import {
  orgAdminAuthCompleteUrl,
  relayAudienceIsShared,
  relayCallbackMatches,
  splitDisplayName,
  verifyRelayAuthToken,
} from "./relay-token.js";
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
import { serializeSessionUser } from "./serialize-user.js";

const identityRouter = Router();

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

const googleSignInForEntity = async (org: {
  googleLoginEnabled: boolean;
  googleClientId: string | null;
  googleClientSecret: string | null;
}) => {
  if (!org.googleLoginEnabled) return { google: false, clientId: null as string | null };
  const creds = await resolveGoogleCredentials(org);
  if (creds) return { google: true, clientId: creds.clientId };
  if (sharedRelayReady()) return { google: true, clientId: null };
  return { google: false, clientId: null };
};

const memberAuthPayload = async (org: {
  id: string;
  name: string;
  slug?: string;
  googleLoginEnabled: boolean;
  googleClientId: string | null;
  googleClientSecret: string | null;
}) => {
  const access = await googleSignInForEntity(org);
  return {
    role: "member" as const,
    organizationId: org.id,
    organizationName: org.name,
    otp: true,
    password: false,
    google: access.google,
    googleClientId: access.clientId,
  };
};

const organizationsAuthPayload = async (
  memberships: Array<{
    roleSlug: string;
    organization: {
      id: string;
      name: string;
      slug: string;
      status: Parameters<typeof organizationStatusMessage>[0];
      googleLoginEnabled: boolean;
      googleClientId: string | null;
      googleClientSecret: string | null;
    };
  }>,
) => {
  const live = memberships.filter((row) => !organizationStatusMessage(row.organization.status));
  const primary = live[0]?.organization ?? memberships[0]?.organization;
  if (!primary) {
    return null;
  }
  // Single entity: same payload as before (one employer name).
  if (live.length <= 1) {
    const base = await memberAuthPayload(primary);
    return {
      ...base,
      organizations: undefined,
      multiEntity: false,
    };
  }

  // Multi-entity: do not leak the full employer roster before OTP.
  // OTP picks the entity after verify (SelectEntityPage). Google still needs an
  // org id up front — expose only Google-enabled entities that can actually start OAuth.
  const googleCandidates = live.filter((row) => row.organization.googleLoginEnabled);
  const googleOrgs: Array<{
    roleSlug: string;
    organization: (typeof live)[number]["organization"];
    clientId: string | null;
  }> = [];
  for (const row of googleCandidates) {
    const access = await googleSignInForEntity(row.organization);
    if (access.google) {
      googleOrgs.push({
        roleSlug: row.roleSlug,
        organization: row.organization,
        clientId: access.clientId,
      });
    }
  }
  const googleOrg = googleOrgs[0];
  return {
    role: "member" as const,
    otp: true,
    password: false,
    multiEntity: true,
    google: googleOrgs.length > 0,
    googleClientId: googleOrg?.clientId ?? null,
    organizations:
      googleOrgs.length > 0
        ? googleOrgs.map((row) => ({
            id: row.organization.id,
            name: row.organization.name,
            slug: row.organization.slug,
            roleSlug: row.roleSlug,
            googleLoginEnabled: true,
            googleClientId: row.clientId,
          }))
        : undefined,
  };
};

const signInPayload = async (
  user: NonNullable<Awaited<ReturnType<typeof loadUserWithMemberships>>>,
) => {
  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
    tokenVersion: user.tokenVersion,
  });
  return { token, user: await serializeSessionUser(user) };
};

const blockedOrgMessage = (
  org: { status: Parameters<typeof organizationStatusMessage>[0] } | null,
) => (org ? organizationStatusMessage(org.status) : null);

const resolveEntityLoginContext = async (email: string) => {
  const user = await loadUserByEmail(email);
  if (!user) {
    return { status: 404 as const, message: OTP_MESSAGES.notFound };
  }

  if (user.memberships.length === 0) {
    const pendingInvite = await findOpenInviteForEmail(email);
    if (!pendingInvite) {
      if (isInstanceAccount(user)) {
        return { status: 400 as const, message: OTP_MESSAGES.instanceAccount };
      }
      const ended = await endedMembershipMessage(user.id);
      if (ended) {
        return { status: 403 as const, message: ended };
      }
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
    const ended = await endedMembershipMessage(user.id);
    if (ended) {
      return { status: 403 as const, message: ended };
    }
    return { status: 404 as const, message: OTP_MESSAGES.notFound };
  }

  return { status: 200 as const, data: await signInPayload(user) };
};

identityRouter.post("/register", (_req, res) => {
  res.status(410).json({
    success: false,
    code: "signup_closed",
    message:
      "Self-serve signup is closed. Ask the organization superadmin to onboard the entity and send an invite.",
  });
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
  const pendingInvite = await findOpenInviteForEmail(email);

  if (pendingInvite && (!user || user.memberships.length === 0)) {
    const blockedMessage = organizationStatusMessage(pendingInvite.organization.status);
    if (blockedMessage) {
      res.status(403).json({ success: false, message: blockedMessage });
      return;
    }
    const payload = await memberAuthPayload(pendingInvite.organization);
    res.json({ success: true, data: payload });
    return;
  }

  if (user && isInstanceAccount(user) && user.memberships.length === 0) {
    res.json({
      success: true,
      data: {
        role: "instance",
        password: false,
        otp: false,
        google: await isOrgAdminGoogleAvailable(),
      },
    });
    return;
  }

  const membership = user?.memberships[0];
  if (membership && user) {
    const blockedAll = user.memberships.every((row) =>
      Boolean(organizationStatusMessage(row.organization.status)),
    );
    if (blockedAll) {
      const blockedMessage = organizationStatusMessage(membership.organization.status);
      res.status(403).json({
        success: false,
        message: blockedMessage || "This entity is not available.",
      });
      return;
    }
    const payload = await organizationsAuthPayload(user.memberships);
    if (!payload) {
      res.status(404).json({ success: false, message: OTP_MESSAGES.notFound });
      return;
    }
    res.json({
      success: true,
      data: payload,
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
        data: await memberAuthPayload(pendingInvite.organization),
      });
      return;
    }
    const ended = await endedMembershipMessage(user.id);
    if (ended) {
      res.status(403).json({ success: false, message: ended });
      return;
    }
  }

  res.status(404).json({
    success: false,
    message: OTP_MESSAGES.notFound,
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

  if (await missingSmtpMessage()) {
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
    const mailed = await sendMail(
      email,
      "loginOtp",
      { code, orgName: context.organization.name, expiresIn: "10 minutes" },
      { organizationId: context.organization.id },
    );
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
    const consume = match || attempts >= LOGIN_OTP_MAX_ATTEMPTS;
    const updated = await tx.loginOtp.updateMany({
      where: {
        id: otp.id,
        consumedAt: null,
        expiresAt: { gt: now },
        attemptCount: otp.attemptCount,
      },
      data: {
        attemptCount: attempts,
        consumedAt: consume ? now : null,
      },
    });
    return match && updated.count === 1;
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

/**
 * The tab that starts a platform sign-in keeps this and returns it on completion, where its nonce
 * must match the one the relay signed. A cookie would be shared by every sign-in in the browser.
 */
const platformRelayContext = (nonce: string | undefined, source: "superadmin" | "web") =>
  nonce ? signGoogleState({ audience: "instance", source, nonce }) : undefined;

identityRouter.get("/google/start", async (req, res) => {
  const source = req.query.source === "superadmin" ? "superadmin" : "web";
  if (req.query.audience === "instance") {
    const started = await instanceGoogleStartUrl({ source });
    if (!started.ok) {
      res.status(started.status).json({
        success: false,
        message: started.message || "Google sign-in is not configured for this entity.",
      });
      return;
    }
    res.clearCookie(GOOGLE_ENTITY_COOKIE, { path: "/api/auth" });
    res.json({
      success: true,
      data: { url: started.url, relayContext: platformRelayContext(started.nonce, source) },
    });
    return;
  }

  const organizationId =
    typeof req.query.organizationId === "string" ? req.query.organizationId : "";
  const inviteToken = typeof req.query.inviteToken === "string" ? req.query.inviteToken : undefined;
  const org = await prisma.organization.findUnique({ where: { id: organizationId } });
  const blockedMessage = org ? organizationStatusMessage(org.status) : null;
  if (blockedMessage) {
    res.status(403).json({ success: false, message: blockedMessage });
    return;
  }
  const googleCreds = org ? await resolveGoogleCredentials(org) : null;
  if (org?.googleLoginEnabled && !googleCreds && sharedRelayReady()) {
    const started = await instanceGoogleStartUrl({ source, fallbackRelay: true });
    if (!started.ok) {
      res.status(started.status).json({
        success: false,
        message: started.message || "Google sign-in is not configured for this entity.",
      });
      return;
    }
    const relayContext = signGoogleState({
      nonce: started.nonce,
      audience: "org",
      orgId: org.id,
      inviteToken,
      source,
    });
    res.cookie(GOOGLE_ENTITY_COOKIE, relayContext, googleEntityCookieOptions());
    res.json({ success: true, data: { url: started.url, relayContext } });
    return;
  }
  if (!org?.googleLoginEnabled || !googleCreds) {
    res
      .status(400)
      .json({ success: false, message: "Google sign-in is not enabled for this entity." });
    return;
  }

  const state = signGoogleState({ audience: "org", orgId: org.id, inviteToken, source });
  const redirectUri = googleRedirectUri("org", source);
  res.json({
    success: true,
    data: { url: googleAuthorizeUrl(googleCreds.clientId, state, redirectUri) },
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

  const source = state.source ?? "web";
  const redirectUri = googleRedirectUri(state.audience, source);

  if (state.audience === "instance") {
    const result = await completeInstanceGoogle(parsed.data.code, redirectUri, { source });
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
      .json({ success: false, message: "Google sign-in is not enabled for this entity." });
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
      redirectUri,
    );
  } catch (error) {
    res.status(401).json({
      success: false,
      message: error instanceof Error ? error.message : "Google sign-in failed.",
    });
    return;
  }

  const completed = await completeEntityGoogleSignIn({
    organizationId: org.id,
    inviteToken: state.inviteToken,
    profile,
  });
  if (completed.status !== 200) {
    res.status(completed.status).json({ success: false, message: completed.message });
    return;
  }
  const user = await loadUserWithMemberships(completed.userId);
  if (!user) {
    throw new Error("Account not found after Google sign-in.");
  }
  res.json({
    success: true,
    data: {
      ...(await signInPayload(user)),
      organizationId: completed.organizationId,
    },
  });
});

identityRouter.post("/google/instance/start", async (req, res) => {
  const parsed = z
    .object({
      organizationName: z.string().optional(),
      fallbackRelay: z.boolean().optional(),
      source: z.enum(["superadmin", "web"]).optional(),
    })
    .safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Invalid start request." });
    return;
  }

  const source = parsed.data.source ?? "superadmin";
  const started = await instanceGoogleStartUrl({
    organizationName: parsed.data.organizationName,
    fallbackRelay: parsed.data.fallbackRelay,
    source,
  });
  if (!started.ok) {
    if (started.message) {
      res.status(started.status).json({ success: false, message: started.message });
      return;
    }
    const mode = await getGoogleOAuthMode();
    res.status(400).json({
      success: false,
      message:
        mode === "relay"
          ? "Google auth relay is not configured. Set GOOGLE_AUTH_RELAY_URL."
          : "Google sign-in is not configured for organization admin.",
    });
    return;
  }
  res.json({
    success: true,
    data: {
      url: started.url,
      mode: started.mode,
      relayContext: platformRelayContext(started.nonce, source),
    },
  });
});

identityRouter.post("/complete", async (req, res) => {
  const parsed = z
    .object({
      token: z.string().min(1),
      relayContext: z.string().min(1).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ success: false, message: "Relay token is required." });
    return;
  }

  let profile;
  try {
    profile = await verifyRelayAuthToken(parsed.data.token);
  } catch (error) {
    res.status(401).json({
      success: false,
      message: error instanceof Error ? error.message : "Invalid relay token.",
    });
    return;
  }

  const names = splitDisplayName(profile.name, profile.email);
  const cookies = (req as { cookies?: Record<string, unknown> }).cookies;
  const cookieContext =
    typeof cookies?.[GOOGLE_ENTITY_COOKIE] === "string" ? cookies[GOOGLE_ENTITY_COOKIE] : "";
  const relayContext = parsed.data.relayContext || cookieContext;
  if (relayContext) {
    res.clearCookie(GOOGLE_ENTITY_COOKIE, { path: "/api/auth" });
  }
  const signedState = relayContext ? readGoogleState(relayContext) : null;
  // Older self-hosted relays return no nonce. They may still finish every sign-in but superadmin's
  // on a shared host, where nothing else in the token says which app started it.
  const state =
    signedState &&
    (!profile.nonce || profile.nonce === signedState.nonce) &&
    consumeJti(signedState.nonce, signedState.exp - Date.now())
      ? signedState
      : null;
  if (parsed.data.relayContext && !state) {
    res.status(400).json({ success: false, message: "Google sign-in expired. Try again." });
    return;
  }
  // Only the tab's own context names the platform app; the cookie serves entity sign-ins alone.
  const platformStart =
    parsed.data.relayContext && state?.audience === "instance" ? state.source : undefined;
  const sharedSuperadminStart = relayAudienceIsShared() && platformStart === "superadmin";
  if (sharedSuperadminStart && !profile.nonce) {
    res.status(400).json({
      success: false,
      message:
        "The Google sign-in service is out of date. Update it, or set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to use your own Google client.",
    });
    return;
  }
  const source = sharedSuperadminStart ? "superadmin" : profile.source;
  // The nonce is chosen by the client. The bound callback is what the relay verified.
  // Check it before any owner, user, or session is created.
  if (source === "superadmin") {
    if (profile.tenantCallback) {
      if (!relayCallbackMatches(profile.tenantCallback, orgAdminAuthCompleteUrl())) {
        res.status(400).json({
          success: false,
          message: "Google sign-in was issued for a different app.",
        });
        return;
      }
    } else if (relayAudienceIsShared()) {
      res.status(400).json({
        success: false,
        message:
          "The Google sign-in service is out of date. Update it, or set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to use your own Google client.",
      });
      return;
    }
  }
  if (source === "web" && relayContext && platformStart !== "web") {
    if (state?.audience !== "org" || state.source !== "web" || !state.orgId) {
      res.status(400).json({ success: false, message: "Google sign-in expired. Try again." });
      return;
    }
    const completed = await completeEntityGoogleSignIn({
      organizationId: state.orgId,
      inviteToken: state.inviteToken,
      profile: {
        email: profile.email,
        firstName: names.firstName,
        lastName: names.lastName,
        picture: profile.picture,
      },
    });
    if (completed.status !== 200) {
      res.status(completed.status).json({ success: false, message: completed.message });
      return;
    }
    const user = await loadUserWithMemberships(completed.userId);
    if (!user) {
      throw new Error("Account not found after Google sign-in.");
    }
    res.json({
      success: true,
      data: {
        ...(await signInPayload(user)),
        organizationId: completed.organizationId,
      },
    });
    return;
  }

  const result = await completeOrgAdminGoogleLogin(
    {
      sub: profile.sub,
      email: profile.email,
      firstName: names.firstName,
      lastName: names.lastName,
      picture: profile.picture,
    },
    { source },
  );
  if (result.status !== 200) {
    res.status(result.status).json({ success: false, message: result.message });
    return;
  }
  res.json({ success: true, data: result.data });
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
  const source = state.source ?? "superadmin";
  const redirectUri = googleRedirectUri("instance", source);
  const result = await completeInstanceGoogle(parsed.data.code, redirectUri, { source });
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
  const sessionUser = await serializeSessionUser(user);
  const accessOrgId = req.platformEntityAccess?.organizationId;
  if (accessOrgId && canEnterEntityAsSuperadmin(req.user)) {
    const organization = await prisma.organization.findUnique({ where: { id: accessOrgId } });
    if (organization && !organizationStatusMessage(organization.status)) {
      const colorScheme = await getInstanceColorScheme();
      const synthetic = serializeSyntheticPlatformMembership(organization, colorScheme);
      const others = (sessionUser.memberships ?? []).filter(
        (row) => (row.organization as { id?: string }).id !== organization.id,
      );
      res.json({
        success: true,
        data: {
          ...sessionUser,
          memberships: [synthetic, ...others],
        },
      });
      return;
    }
  }
  res.json({ success: true, data: sessionUser });
});

identityRouter.post("/exchange-platform-enter", async (req, res) => {
  const parsed = z
    .object({
      enterToken: z.string().trim().min(1, "Enter token is required."),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid enter token.",
    });
    return;
  }

  let enterPayload: ReturnType<typeof verifyPlatformEnterToken>;
  try {
    enterPayload = verifyPlatformEnterToken(parsed.data.enterToken);
  } catch {
    res.status(401).json({
      success: false,
      message: "This entity open link expired. Open the entity again from the platform.",
    });
    return;
  }

  const user = await prisma.user.findUnique({
    where: { id: enterPayload.sub },
    include: userAuthInclude,
  });
  if (!user || user.tokenVersion !== enterPayload.tokenVersion) {
    res.status(401).json({ success: false, message: "Session expired. Sign in again." });
    return;
  }
  if (!user.isPlatformSuperadmin) {
    res.status(403).json({ success: false, message: "Superadmin access required." });
    return;
  }

  const staff = user.instanceStaff;
  const access = {
    isInstanceOwner: Boolean(staff?.isOwner) || !staff,
    instancePanels: staff ? panelsForStaff(staff) : [...ALL_INSTANCE_PANELS],
  };
  if (!canEnterEntityAsSuperadmin(access)) {
    res.status(403).json({
      success: false,
      message: "Opening an entity directly needs Access & Permissions.",
    });
    return;
  }

  const organization = await prisma.organization.findUnique({
    where: { id: enterPayload.organizationId },
  });
  if (!organization) {
    res.status(404).json({ success: false, message: "Entity not found." });
    return;
  }
  const blockedMessage = organizationStatusMessage(organization.status);
  if (blockedMessage) {
    res.status(403).json({
      success: false,
      code: "organization_stopped",
      message: blockedMessage,
    });
    return;
  }

  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: user.isPlatformSuperadmin,
    tokenVersion: user.tokenVersion,
    platformEntityAccess: { organizationId: organization.id },
  });
  const sessionUser = await serializeSessionUser(user);
  const colorScheme = await getInstanceColorScheme();
  const synthetic = serializeSyntheticPlatformMembership(organization, colorScheme);
  const others = (sessionUser.memberships ?? []).filter(
    (row) => (row.organization as { id?: string }).id !== organization.id,
  );

  res.json({
    success: true,
    data: {
      token,
      user: {
        ...sessionUser,
        memberships: [synthetic, ...others],
      },
    },
  });
});

export default identityRouter;
