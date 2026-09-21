import { Router } from "express";
import { env } from "../../config/env.js";
import { instanceGoogleRedirectUri, organizationGoogleRedirectUri } from "../../lib/crypto.js";
import {
  getGoogleOAuthConfig,
  isInstanceGoogleFromEnvironment,
} from "../../lib/google-oauth-config.js";
import { ensureInstance, getGoogleOAuthMode, orgAdminExists } from "../../lib/instance-identity.js";
import { getInstanceColorScheme, getInstanceName } from "../../lib/instance-branding.js";
import { prisma } from "../../lib/prisma.js";
import { isOrgAdminGoogleAvailable } from "../identity/instance-google.js";
import { orgAdminAuthCompleteUrl } from "../identity/relay-token.js";
import { installReadyForLogin } from "./setup-status.js";

const setupRouter = Router();

setupRouter.get("/status", async (_req, res) => {
  const state = await prisma.setupState.findUnique({ where: { id: 1 } });
  const completed = await installReadyForLogin();
  const adminExists = await orgAdminExists();
  const google = await getGoogleOAuthConfig();
  const fromEnvironment = isInstanceGoogleFromEnvironment();
  const colorScheme = await getInstanceColorScheme();
  const organizationName = await getInstanceName();
  const instance = await ensureInstance();
  const mode = await getGoogleOAuthMode();
  const googleAvailable = await isOrgAdminGoogleAvailable();

  res.json({
    success: true,
    data: {
      completed: completed || adminExists,
      adminExists,
      smtpConfigured:
        Boolean(env.SMTP_HOST) ||
        Boolean(env.smtp.user && env.smtp.pass) ||
        Boolean(await prisma.smtpSettings.findUnique({ where: { id: 1 } })),
      googleConfigured: googleAvailable,
      googleClientId: google?.clientId ?? "",
      googleSource: google?.source ?? null,
      googleEditable: !fromEnvironment,
      googleOAuthMode: mode,
      tenantId: instance.id,
      authCompleteUrl: orgAdminAuthCompleteUrl(),
      ownerEmail: state?.ownerEmail ?? "",
      organizationName,
      instanceRedirectUri: instanceGoogleRedirectUri(),
      organizationRedirectUri: organizationGoogleRedirectUri(),
      colorScheme,
      relayConfigured: Boolean(env.googleAuthRelay.url && env.googleAuthRelay.issuer),
    },
  });
});

setupRouter.post("/google", async (_req, res) => {
  res.status(410).json({
    success: false,
    message:
      "Organization admin Google sign-in uses the shared auth relay (or own OAuth after switch-over). Open Sign in with Google.",
  });
});

setupRouter.post("/complete", async (_req, res) => {
  res.status(410).json({
    success: false,
    message: "Create the organization admin with Google sign-in at /superadmin.",
  });
});

setupRouter.post("/owner", async (_req, res) => {
  res.status(410).json({
    success: false,
    message:
      "Password setup is disabled. Create the organization admin with Google sign-in at /superadmin.",
  });
});

export default setupRouter;
