import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import { buildColorScheme, DEFAULT_ORG_COLORS } from "../../lib/colors.js";
import {
  encryptSecret,
  instanceGoogleRedirectUri,
  organizationGoogleRedirectUri,
} from "../../lib/crypto.js";
import {
  getGoogleOAuthConfig,
  isInstanceGoogleFromEnvironment,
} from "../../lib/google-oauth-config.js";
import { ALL_INSTANCE_PANELS } from "../../lib/instance-panels.js";
import { signAuthToken } from "../../lib/jwt.js";
import { hashPassword } from "../../lib/password.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { serializeUser } from "../identity/serialize-user.js";
import { sendMail } from "../notifications/mailer.js";
import { unauthenticatedGoogleBootstrapBlocked } from "./setup-google-bootstrap.js";

const setupRouter = Router();

const smtpSchema = z.object({
  host: z.string().min(1),
  port: z.number().int().positive(),
  username: z.string().min(1),
  password: z.string().min(1),
  fromEmail: z.string().email(),
  fromName: z.string().min(1).optional(),
});

const setupSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8, "Password must be at least 8 characters."),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  phone: z.string().optional(),
  smtp: smtpSchema,
});

const googleBootstrapSchema = z.object({
  ownerEmail: z.string().email(),
  clientId: z.string().optional(),
  clientSecret: z.string().optional(),
});

setupRouter.get("/status", async (_req, res) => {
  const state = await prisma.setupState.findUnique({ where: { id: 1 } });
  const google = await getGoogleOAuthConfig();
  const fromEnvironment = isInstanceGoogleFromEnvironment();
  res.json({
    success: true,
    data: {
      completed: Boolean(state?.completed),
      smtpConfigured:
        Boolean(env.SMTP_HOST) ||
        Boolean(env.smtp.user && env.smtp.pass) ||
        Boolean(await prisma.smtpSettings.findUnique({ where: { id: 1 } })),
      googleConfigured: Boolean(google),
      googleClientId: google?.clientId ?? "",
      googleSource: google?.source ?? null,
      googleEditable: !fromEnvironment && !(state?.ownerEmail && google),
      ownerEmail: state?.ownerEmail ?? "",
      instanceRedirectUri: instanceGoogleRedirectUri(),
      organizationRedirectUri: organizationGoogleRedirectUri(),
    },
  });
});

// Google first-run bootstrap kept for later; password /complete is the active path.
setupRouter.post("/google", async (req, res) => {
  const existing = await prisma.setupState.findUnique({ where: { id: 1 } });
  const google = await getGoogleOAuthConfig();
  const blocked = unauthenticatedGoogleBootstrapBlocked({
    completed: existing?.completed,
    ownerEmail: existing?.ownerEmail,
    googleConfigured: Boolean(google),
  });
  if (!blocked.ok) {
    res.status(blocked.status).json({
      success: false,
      message: blocked.message,
    });
    return;
  }

  const parsed = googleBootstrapSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message:
        parsed.error.issues[0]?.message ??
        "Google Client ID, Secret, and owner email are required.",
    });
    return;
  }

  const ownerEmail = existing?.ownerEmail ?? parsed.data.ownerEmail.toLowerCase().trim();
  const fromEnvironment = isInstanceGoogleFromEnvironment();
  const storedGoogle = await prisma.googleOAuthSettings.findUnique({ where: { id: 1 } });
  if (!fromEnvironment && !storedGoogle) {
    const clientId = parsed.data.clientId?.trim() ?? "";
    const clientSecret = parsed.data.clientSecret?.trim() ?? "";
    if (!google && (!clientId || !clientSecret)) {
      res.status(400).json({
        success: false,
        message: "Google Client ID and Secret are required.",
      });
      return;
    }
    if (clientId && clientSecret) {
      try {
        await prisma.googleOAuthSettings.create({
          data: {
            id: 1,
            clientId,
            clientSecret: encryptSecret(clientSecret),
          },
        });
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) {
          throw error;
        }
      }
    }
  }

  if (!existing?.ownerEmail) {
    let claimedCount = 0;
    if (existing) {
      const claimed = await prisma.setupState.updateMany({
        where: { id: 1, ownerEmail: null, completed: false },
        data: { ownerEmail },
      });
      claimedCount = claimed.count;
    } else {
      try {
        await prisma.setupState.create({
          data: { id: 1, completed: false, ownerEmail },
        });
        claimedCount = 1;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")) {
          throw error;
        }
      }
    }
    if (claimedCount === 0) {
      const latest = await prisma.setupState.findUnique({ where: { id: 1 } });
      if (latest?.ownerEmail && latest.ownerEmail !== ownerEmail) {
        res.status(409).json({
          success: false,
          message:
            "Google sign-in is already saved. Continue with the named Google account to create the organization superadmin.",
        });
        return;
      }
    }
  }

  const saved = await getGoogleOAuthConfig();
  res.json({
    success: true,
    message:
      "Google sign-in is ready. Continue with the named Google account to create the organization superadmin.",
    data: {
      configured: Boolean(saved),
      googleClientId: saved?.clientId ?? "",
      ownerEmail,
      instanceRedirectUri: instanceGoogleRedirectUri(),
      organizationRedirectUri: organizationGoogleRedirectUri(),
    },
  });
});

setupRouter.post("/complete", async (req, res) => {
  const existing = await prisma.setupState.findUnique({ where: { id: 1 } });
  if (existing?.completed) {
    res.status(409).json({ success: false, message: "Setup is already complete." });
    return;
  }

  const parsed = setupSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ success: false, message: parsed.error.issues[0]?.message ?? "Invalid setup data." });
    return;
  }

  const { email, password, firstName, lastName, phone, smtp } = parsed.data;
  const normalizedEmail = email.toLowerCase().trim();

  const user = await prisma.$transaction(async (tx) => {
    const created = await tx.user.create({
      data: {
        email: normalizedEmail,
        passwordHash: await hashPassword(password),
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        phone: phone?.trim() || null,
        isPlatformSuperadmin: true,
        colorScheme: buildColorScheme(DEFAULT_ORG_COLORS),
      },
    });

    const staff = await tx.instanceStaff.create({
      data: { userId: created.id, isOwner: true },
    });
    await tx.instanceStaffPanel.createMany({
      data: ALL_INSTANCE_PANELS.map((panel) => ({ staffId: staff.id, panel })),
    });

    await tx.smtpSettings.upsert({
      where: { id: 1 },
      update: {
        host: smtp.host,
        port: smtp.port,
        username: smtp.username,
        password: smtp.password,
        fromEmail: smtp.fromEmail,
        fromName: smtp.fromName ?? "MittArv HRMS",
      },
      create: {
        id: 1,
        host: smtp.host,
        port: smtp.port,
        username: smtp.username,
        password: smtp.password,
        fromEmail: smtp.fromEmail,
        fromName: smtp.fromName ?? "MittArv HRMS",
      },
    });

    await tx.setupState.upsert({
      where: { id: 1 },
      update: {
        completed: true,
        completedAt: new Date(),
        ownerEmail: normalizedEmail,
      },
      create: {
        id: 1,
        completed: true,
        completedAt: new Date(),
        ownerEmail: normalizedEmail,
      },
    });

    return tx.user.findUniqueOrThrow({
      where: { id: created.id },
      include: {
        memberships: {
          include: { organization: true },
          orderBy: { createdAt: "asc" },
        },
        instanceStaff: { include: { panels: true } },
      },
    });
  });

  try {
    await sendMail(user.email, "superadminWelcome", {
      firstName: user.firstName,
      appUrl: env.appUrl,
    });

    await sendMail(user.email, "smtpTest", {
      fromEmail: smtp.fromEmail,
    });
  } catch (error) {
    console.error("[mail] setup mail failed", error);
  }

  const token = signAuthToken({
    sub: user.id,
    email: user.email,
    isPlatformSuperadmin: true,
    tokenVersion: user.tokenVersion,
  });

  res.status(201).json({
    success: true,
    message: "Superadmin setup is complete.",
    data: {
      token,
      user: serializeUser(user),
    },
  });
});

export default setupRouter;
