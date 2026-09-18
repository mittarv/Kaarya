import { Router } from "express";
import { z } from "zod";
import { env } from "../../config/env.js";
import {
  encryptSecret,
  instanceGoogleRedirectUri,
  organizationGoogleRedirectUri,
} from "../../lib/crypto.js";
import {
  getGoogleOAuthConfig,
  isInstanceGoogleFromEnvironment,
} from "../../lib/google-oauth-config.js";
import { Prisma, prisma } from "../../lib/prisma.js";
import { unauthenticatedGoogleBootstrapBlocked } from "./setup-google-bootstrap.js";
import { getInstanceColorScheme, getInstanceName } from "../../lib/instance-branding.js";
import { createSetupOwner } from "./setup-owner.js";
import { installReadyForLogin } from "./setup-status.js";

const setupRouter = Router();

const ownerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  organizationName: z.string().trim().min(2).max(100),
  firstName: z.string().trim().min(1).max(191).optional(),
  lastName: z.string().trim().min(1).max(191).optional(),
});

const googleBootstrapSchema = z.object({
  ownerEmail: z.string().email(),
  clientId: z.string().optional(),
  clientSecret: z.string().optional(),
});

setupRouter.get("/status", async (_req, res) => {
  const state = await prisma.setupState.findUnique({ where: { id: 1 } });
  const completed = await installReadyForLogin();
  const google = await getGoogleOAuthConfig();
  const fromEnvironment = isInstanceGoogleFromEnvironment();
  const colorScheme = await getInstanceColorScheme();
  const organizationName = await getInstanceName();
  res.json({
    success: true,
    data: {
      completed,
      smtpConfigured:
        Boolean(env.SMTP_HOST) ||
        Boolean(env.smtp.user && env.smtp.pass) ||
        Boolean(await prisma.smtpSettings.findUnique({ where: { id: 1 } })),
      googleConfigured: Boolean(google),
      googleClientId: google?.clientId ?? "",
      googleSource: google?.source ?? null,
      googleEditable: !fromEnvironment && !(state?.ownerEmail && google),
      ownerEmail: state?.ownerEmail ?? "",
      organizationName,
      instanceRedirectUri: instanceGoogleRedirectUri(),
      organizationRedirectUri: organizationGoogleRedirectUri(),
      colorScheme,
    },
  });
});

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

setupRouter.post("/complete", async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Create the organization superadmin with email and password at /superadmin.",
  });
});

setupRouter.post("/owner", async (req, res) => {
  const parsed = ownerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Invalid organization admin details.",
    });
    return;
  }

  const result = await createSetupOwner(parsed.data);
  if (!result.ok) {
    res.status(result.status).json({ success: false, message: result.message });
    return;
  }

  res.status(201).json({
    success: true,
    message: "Organization admin created.",
    data: result.data,
  });
});

export default setupRouter;
