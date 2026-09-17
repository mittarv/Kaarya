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
import { prisma } from "../../lib/prisma.js";

const setupRouter = Router();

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
      googleEditable: !fromEnvironment,
      ownerEmail: state?.ownerEmail ?? "",
      instanceRedirectUri: instanceGoogleRedirectUri(),
      organizationRedirectUri: organizationGoogleRedirectUri(),
    },
  });
});

setupRouter.post("/google", async (req, res) => {
  const existing = await prisma.setupState.findUnique({ where: { id: 1 } });
  if (existing?.completed) {
    res.status(409).json({
      success: false,
      message: "Setup is already complete.",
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

  const ownerEmail = parsed.data.ownerEmail.toLowerCase().trim();
  const fromEnvironment = isInstanceGoogleFromEnvironment();
  if (!fromEnvironment) {
    const clientId = parsed.data.clientId?.trim() ?? "";
    const clientSecret = parsed.data.clientSecret?.trim() ?? "";
    const google = await getGoogleOAuthConfig();
    if (!google && (!clientId || !clientSecret)) {
      res.status(400).json({
        success: false,
        message: "Google Client ID and Secret are required.",
      });
      return;
    }
    if (clientId && clientSecret) {
      await prisma.googleOAuthSettings.upsert({
        where: { id: 1 },
        update: {
          clientId,
          clientSecret: encryptSecret(clientSecret),
        },
        create: {
          id: 1,
          clientId,
          clientSecret: encryptSecret(clientSecret),
        },
      });
    } else if (clientId && google) {
      await prisma.googleOAuthSettings.update({
        where: { id: 1 },
        data: { clientId },
      });
    }
  }

  await prisma.setupState.upsert({
    where: { id: 1 },
    update: { ownerEmail },
    create: { id: 1, completed: false, ownerEmail },
  });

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
    message: "Create the organization superadmin with Google sign-in at /superadmin.",
  });
});

export default setupRouter;
