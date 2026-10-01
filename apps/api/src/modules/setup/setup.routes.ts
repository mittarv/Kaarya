import { Router } from "express";
import { env } from "../../config/env.js";
import { instanceGoogleRedirectUri, organizationGoogleRedirectUri } from "../../lib/crypto.js";
import {
  getGoogleOAuthConfig,
  isInstanceGoogleFromEnvironment,
} from "../../lib/google-oauth-config.js";
import { ensureInstance, orgAdminExists } from "../../lib/instance-identity.js";
import { getInstanceColorScheme, getInstanceName } from "../../lib/instance-branding.js";
import { prisma } from "../../lib/prisma.js";
import { orgAdminAuthCompleteUrl } from "../identity/relay-token.js";
import { installReadyForLogin } from "./setup-status.js";

const setupRouter = Router();

setupRouter.get("/status", async (_req, res) => {
  const relayConfigured = Boolean(env.googleAuthRelay.url && env.googleAuthRelay.issuer);
  const [state, completed, adminExists, google, colorScheme, organizationName, instance, smtpRow] =
    await Promise.all([
      prisma.setupState.findUnique({ where: { id: 1 } }),
      installReadyForLogin(),
      orgAdminExists(),
      getGoogleOAuthConfig(),
      getInstanceColorScheme(),
      getInstanceName(),
      ensureInstance(),
      prisma.smtpSettings.findUnique({ where: { id: 1 }, select: { id: true } }),
    ]);
  const fromEnvironment = isInstanceGoogleFromEnvironment();

  res.json({
    success: true,
    data: {
      completed: completed || adminExists,
      adminExists,
      smtpConfigured:
        Boolean(env.SMTP_HOST) || Boolean(env.smtp.user && env.smtp.pass) || Boolean(smtpRow),
      googleConfigured: Boolean(google) || relayConfigured,
      googleClientId: google?.clientId ?? "",
      googleSource: google?.source ?? null,
      googleEditable: !fromEnvironment,
      googleOAuthMode: google ? "own" : "relay",
      tenantId: instance.id,
      authCompleteUrl: orgAdminAuthCompleteUrl(),
      ownerEmail: state?.ownerEmail ?? "",
      organizationName,
      instanceRedirectUri: instanceGoogleRedirectUri(),
      organizationRedirectUri: organizationGoogleRedirectUri(),
      colorScheme,
      relayConfigured,
    },
  });
});

export default setupRouter;
