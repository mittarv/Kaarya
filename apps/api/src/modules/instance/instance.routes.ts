import { Router } from "express";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import {
  encryptSecret,
  instanceGoogleRedirectUri,
  organizationGoogleRedirectUri,
} from "../../lib/crypto.js";
import {
  getGoogleOAuthConfig,
  isInstanceGoogleConfigured,
  isInstanceGoogleFromEnvironment,
} from "../../lib/google-oauth-config.js";
import { getGoogleOAuthMode, setGoogleOAuthMode } from "../../lib/instance-identity.js";
import { env } from "../../config/env.js";
import { orgAdminAuthCompleteUrl } from "../identity/relay-token.js";
import {
  requireAuth,
  requireInstancePanel,
  requireSuperadmin,
  type AuthedRequest,
} from "../../middleware/auth.js";
import { getSmtpConfig, sendSmtpTestMail } from "../notifications/mailer.js";
import {
  buildEntityActivity,
  buildOverviewAlerts,
  buildEntityTrends,
  buildTrend,
  employeeGrowthPercent,
  greetingNameOf,
  isActiveEmployment,
  overviewRangeStart,
  startOfUtcMonth,
  type OverviewRange,
} from "./overview.js";
import { serializePlatformOverview, type OverviewActivityItem } from "./serialize-overview.js";
import { buildColorScheme, schemeToPicked } from "../../lib/colors.js";
import {
  getInstanceColorScheme,
  getInstanceName,
  parseOrganizationName,
  saveInstanceColorScheme,
  saveInstanceName,
} from "../../lib/instance-branding.js";

const instanceRouter = Router();

const smtpSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().positive(),
  username: z.string().min(1),
  password: z.string().optional(),
  fromEmail: z.string().email(),
  fromName: z.string().min(1).optional(),
});

const smtpTestSchema = z.object({
  to: z.string().email(),
  host: z.string().min(1).optional(),
  port: z.number().int().positive().optional(),
  username: z.string().min(1).optional(),
  password: z.string().optional(),
  fromEmail: z.string().email().optional(),
  fromName: z.string().min(1).optional(),
});

const googleSchema = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().optional(),
});

const overviewQuery = z.object({
  range: z.enum(["7d", "30d", "year"]).default("30d"),
});

const personInitials = (firstName: string, lastName: string) =>
  `${firstName.trim().charAt(0)}${lastName.trim().charAt(0)}`.toUpperCase() || null;

instanceRouter.get(
  "/overview",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("overview"),
  async (req: AuthedRequest, res) => {
    const parsed = overviewQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid overview query.",
      });
      return;
    }

    const range: OverviewRange = parsed.data.range;
    const now = new Date();
    const rangeStart = overviewRangeStart(range, now);
    const monthStart = startOfUtcMonth(now);

    const [
      organizations,
      membershipGroups,
      pendingInviteGroups,
      employeesThisMonth,
      entitiesThisMonth,
      expiredInvites,
      employeesBeforeRange,
      invitationsBeforeRange,
      employeeEvents,
      invitationEvents,
      trendMemberships,
      recentMemberships,
      recentInvites,
      smtp,
      googleConfigured,
      storedSmtp,
    ] = await Promise.all([
      prisma.organization.findMany({
        select: { id: true, name: true, createdAt: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.membership.groupBy({
        by: ["organizationId", "employmentStatus"],
        _count: { _all: true },
      }),
      prisma.invite.groupBy({
        by: ["organizationId"],
        // Match Entities: open ORG_ADMIN invites only (not employee onboarding invites).
        where: { acceptedAt: null, kind: "ORG_ADMIN" },
        _count: { _all: true },
      }),
      prisma.membership.count({
        where: { createdAt: { gte: monthStart } },
      }),
      prisma.organization.count({
        where: { createdAt: { gte: monthStart } },
      }),
      prisma.invite.count({
        where: { acceptedAt: null, kind: "ORG_ADMIN", expiresAt: { lt: now } },
      }),
      prisma.membership.count({
        where: {
          createdAt: { lt: rangeStart },
          employmentStatus: { in: ["active", "on_leave"] },
        },
      }),
      prisma.invite.count({
        where: { createdAt: { lt: rangeStart } },
      }),
      prisma.membership.findMany({
        where: { createdAt: { gte: rangeStart } },
        select: { createdAt: true, employmentStatus: true },
      }),
      prisma.invite.findMany({
        where: { createdAt: { gte: rangeStart } },
        select: { createdAt: true },
      }),
      prisma.membership.findMany({
        where: { employmentStatus: { in: ["active", "on_leave"] } },
        select: { organizationId: true, createdAt: true, employmentStatus: true },
      }),
      prisma.membership.findMany({
        take: 8,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          createdAt: true,
          user: { select: { firstName: true, lastName: true } },
          organization: { select: { name: true } },
        },
      }),
      prisma.invite.findMany({
        take: 8,
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          email: true,
          createdAt: true,
          acceptedAt: true,
          organization: { select: { name: true } },
        },
      }),
      getSmtpConfig(),
      isInstanceGoogleConfigured(),
      prisma.smtpSettings.findUnique({ where: { id: 1 }, select: { updatedAt: true } }),
    ]);

    const employeeCounts = new Map<string, number>();
    let activeEmployees = 0;
    for (const row of membershipGroups) {
      if (!isActiveEmployment(row.employmentStatus)) {
        continue;
      }
      activeEmployees += row._count._all;
      employeeCounts.set(
        row.organizationId,
        (employeeCounts.get(row.organizationId) ?? 0) + row._count._all,
      );
    }

    const invitationCounts = new Map<string, number>();
    let pendingInvites = 0;
    for (const row of pendingInviteGroups) {
      pendingInvites += row._count._all;
      invitationCounts.set(row.organizationId, row._count._all);
    }

    const smtpConfigured = Boolean(smtp);
    const alerts = buildOverviewAlerts({
      smtpConfigured,
      entityCount: organizations.length,
    });

    const recentActivity: OverviewActivityItem[] = [];
    const activityHorizon = new Date(now);
    activityHorizon.setUTCDate(activityHorizon.getUTCDate() - 60);
    for (const org of organizations) {
      if (org.createdAt.getTime() < activityHorizon.getTime()) {
        continue;
      }
      recentActivity.push({
        id: `entity-${org.id}`,
        kind: "entity",
        name: org.name,
        message: `New entity created: ${org.name}`,
        at: org.createdAt.toISOString(),
        initials: null,
      });
    }
    for (const membership of recentMemberships) {
      const name = `${membership.user.firstName} ${membership.user.lastName}`.trim();
      recentActivity.push({
        id: `join-${membership.id}`,
        kind: "join",
        name,
        message: `joined ${membership.organization.name}`,
        at: membership.createdAt.toISOString(),
        initials: personInitials(membership.user.firstName, membership.user.lastName),
      });
    }
    for (const invite of recentInvites) {
      recentActivity.push({
        id: `invite-${invite.id}`,
        kind: "invite",
        name: invite.email,
        message: invite.acceptedAt
          ? `accepted an invitation for ${invite.organization.name}`
          : `Invitation sent to ${invite.email}`,
        at: invite.createdAt.toISOString(),
        initials: null,
      });
    }
    if (storedSmtp) {
      recentActivity.push({
        id: "email-smtp",
        kind: "email",
        name: null,
        message: "Email settings were updated",
        at: storedSmtp.updatedAt.toISOString(),
        initials: null,
      });
    }
    const latestActivity = recentActivity.toSorted((a, b) => b.at.localeCompare(a.at));

    res.json({
      success: true,
      data: serializePlatformOverview({
        greetingName: greetingNameOf(req.user ?? {}),
        smtpConfigured,
        googleConfigured,
        alerts,
        stats: {
          totalEntities: organizations.length,
          entitiesThisMonth,
          activeEmployees,
          employeesThisMonth,
          employeeGrowthPercent: employeeGrowthPercent(activeEmployees, employeesThisMonth),
          pendingInvites,
          invitesNeedingAttention: expiredInvites,
          systemStatus: smtpConfigured ? "operational" : "attention",
          systemStatusDetail: smtpConfigured
            ? "All services online"
            : "Email delivery is not configured",
        },
        activity: {
          range,
          trend: buildTrend({
            range,
            now,
            employeesBeforeRange,
            invitationsBeforeRange,
            employeeEvents: employeeEvents.filter((row) =>
              isActiveEmployment(row.employmentStatus),
            ),
            invitationEvents,
          }),
          entityTrends: buildEntityTrends({
            range,
            now,
            organizations,
            memberships: trendMemberships,
          }),
          entities: buildEntityActivity({
            organizations,
            employeeCounts,
            invitationCounts,
          }),
        },
        recentActivity: latestActivity.slice(0, 6),
      }),
    });
  },
);

instanceRouter.get(
  "/smtp",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("email"),
  async (_req, res) => {
    const config = await getSmtpConfig();
    const stored = await prisma.smtpSettings.findUnique({ where: { id: 1 } });
    const fromEnvironment = config?.source === "environment";
    res.json({
      success: true,
      data: {
        configured: Boolean(config),
        source: config?.source ?? null,
        isEditable: !fromEnvironment,
        host: config?.host ?? "smtp.gmail.com",
        port: config?.port ?? 587,
        username: config?.username ?? "",
        fromEmail: config?.fromEmail ?? "",
        fromName: config?.fromName ?? "Kaarya",
        passwordSet: Boolean(config?.password),
        storedInDatabase: Boolean(stored),
      },
    });
  },
);

instanceRouter.put(
  "/smtp",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("email"),
  async (req: AuthedRequest, res) => {
    const current = await getSmtpConfig();
    if (current?.source === "environment") {
      res.status(409).json({
        success: false,
        message: "SMTP is configured from environment and cannot be edited here.",
      });
      return;
    }
    const parsed = smtpSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid SMTP settings.",
      });
      return;
    }

    const existing = await prisma.smtpSettings.findUnique({ where: { id: 1 } });
    const password = parsed.data.password?.trim() || existing?.password;
    if (!password) {
      res.status(400).json({ success: false, message: "SMTP password is required." });
      return;
    }

    const saved = await prisma.smtpSettings.upsert({
      where: { id: 1 },
      update: {
        host: parsed.data.host.trim(),
        port: parsed.data.port,
        username: parsed.data.username.trim(),
        password,
        fromEmail: parsed.data.fromEmail.trim(),
        fromName: parsed.data.fromName?.trim() || "Kaarya",
      },
      create: {
        id: 1,
        host: parsed.data.host.trim(),
        port: parsed.data.port,
        username: parsed.data.username.trim(),
        password,
        fromEmail: parsed.data.fromEmail.trim(),
        fromName: parsed.data.fromName?.trim() || "Kaarya",
      },
    });

    res.json({
      success: true,
      message: "Instance mail settings saved.",
      data: {
        configured: true,
        source: "database",
        isEditable: true,
        host: saved.host,
        port: saved.port,
        username: saved.username,
        fromEmail: saved.fromEmail,
        fromName: saved.fromName,
        passwordSet: true,
        storedInDatabase: true,
      },
    });
  },
);

instanceRouter.post(
  "/smtp/test",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("email"),
  async (req, res) => {
    const current = await getSmtpConfig();
    const parsed = smtpTestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Enter a valid email address.",
      });
      return;
    }

    if (current?.source === "environment" && parsed.data.host) {
      res.status(409).json({
        success: false,
        message: "SMTP is configured from environment. Test uses those values only.",
      });
      return;
    }

    try {
      await sendSmtpTestMail(parsed.data.to.trim(), {
        host: parsed.data.host,
        port: parsed.data.port,
        username: parsed.data.username,
        password: parsed.data.password,
        fromEmail: parsed.data.fromEmail,
        fromName: parsed.data.fromName,
      });
      res.json({
        success: true,
        message: `Test email sent to ${parsed.data.to.trim()}.`,
      });
    } catch (error) {
      res.status(400).json({
        success: false,
        message: error instanceof Error ? error.message : "Could not send test email.",
      });
    }
  },
);

instanceRouter.delete(
  "/smtp",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("email"),
  async (_req, res) => {
    const current = await getSmtpConfig();
    if (current?.source === "environment") {
      res.status(409).json({
        success: false,
        message: "SMTP is configured from environment and cannot be cleared here.",
      });
      return;
    }

    await prisma.smtpSettings.deleteMany({ where: { id: 1 } });
    const fallback = await getSmtpConfig();

    res.json({
      success: true,
      message: "SMTP settings cleared.",
      data: {
        configured: Boolean(fallback),
        source: fallback?.source ?? null,
        isEditable: fallback?.source !== "environment",
        host: fallback?.host ?? "smtp.gmail.com",
        port: fallback?.port ?? 587,
        username: fallback?.username ?? "",
        fromEmail: fallback?.fromEmail ?? "",
        fromName: fallback?.fromName ?? "Kaarya",
        passwordSet: Boolean(fallback?.password),
        storedInDatabase: false,
      },
    });
  },
);

instanceRouter.get(
  "/google",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("authentication"),
  async (_req, res) => {
    const stored = await prisma.googleOAuthSettings.findUnique({ where: { id: 1 } });
    const google = await getGoogleOAuthConfig();
    const fromEnvironment = isInstanceGoogleFromEnvironment();
    const mode = await getGoogleOAuthMode();
    res.json({
      success: true,
      data: {
        configured: Boolean(google),
        clientId: google?.clientId ?? stored?.clientId ?? "",
        secretSet: Boolean(google?.clientSecret || stored?.clientSecret),
        source: google?.source ?? null,
        isEditable: !fromEnvironment,
        googleOAuthMode: mode,
        relayConfigured: Boolean(env.googleAuthRelay.url && env.googleAuthRelay.issuer),
        authCompleteUrl: orgAdminAuthCompleteUrl(),
        instanceRedirectUri: instanceGoogleRedirectUri(),
        organizationRedirectUri: organizationGoogleRedirectUri(),
      },
    });
  },
);

instanceRouter.put(
  "/google",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("authentication"),
  async (req, res) => {
    if (isInstanceGoogleFromEnvironment()) {
      res.status(409).json({
        success: false,
        message: "Google sign-in is configured from environment and cannot be edited here.",
      });
      return;
    }
    const parsed = googleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        success: false,
        message: parsed.error.issues[0]?.message ?? "Invalid Google sign-in settings.",
      });
      return;
    }

    const existing = await prisma.googleOAuthSettings.findUnique({ where: { id: 1 } });
    const clientSecret = parsed.data.clientSecret?.trim();
    const secretCipher = clientSecret ? encryptSecret(clientSecret) : existing?.clientSecret;
    if (!secretCipher) {
      res.status(400).json({ success: false, message: "Google Client Secret is required." });
      return;
    }

    const saved = await prisma.googleOAuthSettings.upsert({
      where: { id: 1 },
      update: {
        clientId: parsed.data.clientId.trim(),
        clientSecret: secretCipher,
      },
      create: {
        id: 1,
        clientId: parsed.data.clientId.trim(),
        clientSecret: secretCipher,
      },
    });

    // Saving own OAuth credentials prefers them for Org Admin; relay remains the fallback
    // when credentials are cleared / not configured.
    await setGoogleOAuthMode("own");

    res.json({
      success: true,
      message:
        "Own Google OAuth saved. Organization admin sign-in now uses these credentials; the shared relay is the fallback when they are not set.",
      data: {
        configured: true,
        clientId: saved.clientId,
        secretSet: true,
        source: "database",
        isEditable: true,
        googleOAuthMode: "own",
        relayConfigured: Boolean(env.googleAuthRelay.url && env.googleAuthRelay.issuer),
        authCompleteUrl: orgAdminAuthCompleteUrl(),
        instanceRedirectUri: instanceGoogleRedirectUri(),
        organizationRedirectUri: organizationGoogleRedirectUri(),
      },
    });
  },
);

instanceRouter.delete(
  "/google",
  requireAuth,
  requireSuperadmin,
  requireInstancePanel("authentication"),
  async (_req, res) => {
    if (isInstanceGoogleFromEnvironment()) {
      res.status(409).json({
        success: false,
        message:
          "Google sign-in is configured from environment and cannot be cleared here. Remove GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET from the API env to fall back to the shared relay.",
      });
      return;
    }

    await prisma.googleOAuthSettings.deleteMany({ where: { id: 1 } });
    await setGoogleOAuthMode("relay");

    res.json({
      success: true,
      message:
        "Own Google OAuth cleared. Organization admin sign-in now uses the shared auth relay again.",
      data: {
        configured: false,
        clientId: "",
        secretSet: false,
        source: null,
        isEditable: true,
        googleOAuthMode: "relay",
        relayConfigured: Boolean(env.googleAuthRelay.url && env.googleAuthRelay.issuer),
        authCompleteUrl: orgAdminAuthCompleteUrl(),
        instanceRedirectUri: instanceGoogleRedirectUri(),
        organizationRedirectUri: organizationGoogleRedirectUri(),
      },
    });
  },
);

const brandingGuards = [requireAuth, requireSuperadmin, requireInstancePanel("branding")] as const;

instanceRouter.get("/branding", ...brandingGuards, async (_req, res) => {
  const [colorScheme, organizationName] = await Promise.all([
    getInstanceColorScheme(),
    getInstanceName(),
  ]);
  res.json({
    success: true,
    data: {
      organizationName,
      colorScheme,
      colors: schemeToPicked(colorScheme),
    },
  });
});

instanceRouter.patch("/branding", ...brandingGuards, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      colors: z.record(z.string(), z.string()).optional(),
      organizationName: z.string().optional(),
    })
    .refine((data) => Boolean(data.colors) || data.organizationName !== undefined, {
      message: "Provide an organization name or colors.",
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Provide an organization name or colors.",
    });
    return;
  }

  let organizationName: string | undefined;
  if (parsed.data.organizationName !== undefined) {
    const named = parseOrganizationName(parsed.data.organizationName);
    if (!named.ok) {
      res.status(400).json({ success: false, message: named.message });
      return;
    }
    organizationName = named.name;
  }

  let colorScheme;
  try {
    colorScheme = parsed.data.colors
      ? buildColorScheme(parsed.data.colors)
      : await getInstanceColorScheme();
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error instanceof Error ? error.message : "Invalid color scheme.",
    });
    return;
  }

  if (organizationName) {
    await saveInstanceName(organizationName);
  }
  if (parsed.data.colors) {
    await saveInstanceColorScheme(colorScheme);
  }

  const savedName = organizationName ?? (await getInstanceName());
  res.json({
    success: true,
    message: parsed.data.colors ? "Branding saved." : "Organization name saved.",
    data: {
      organizationName: savedName,
      colorScheme,
      colors: schemeToPicked(colorScheme),
    },
  });
});

export default instanceRouter;
