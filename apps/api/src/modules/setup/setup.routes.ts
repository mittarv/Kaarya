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
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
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
      googleEditable: Boolean(google) ? !fromEnvironment : !fromEnvironment,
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
  if (isInstanceGoogleFromEnvironment()) {
    res.status(409).json({
      success: false,
      message: "Google sign-in is configured from environment and cannot be edited here.",
    });
    return;
  }
  const parsed = googleBootstrapSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      success: false,
      message: parsed.error.issues[0]?.message ?? "Google Client ID and Secret are required.",
    });
    return;
  }

  const saved = await prisma.googleOAuthSettings.upsert({
    where: { id: 1 },
    update: {
      clientId: parsed.data.clientId.trim(),
      clientSecret: encryptSecret(parsed.data.clientSecret.trim()),
    },
    create: {
      id: 1,
      clientId: parsed.data.clientId.trim(),
      clientSecret: encryptSecret(parsed.data.clientSecret.trim()),
    },
  });

  res.json({
    success: true,
    message: "Google sign-in is ready. Continue with Google to create the organization superadmin.",
    data: {
      configured: true,
      googleClientId: saved.clientId,
      instanceRedirectUri: instanceGoogleRedirectUri(),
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
