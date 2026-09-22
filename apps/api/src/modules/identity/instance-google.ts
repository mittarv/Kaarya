import { env } from "../../config/env.js";
import { instanceGoogleRedirectUri, signGoogleState } from "../../lib/crypto.js";
import { getGoogleOAuthConfig } from "../../lib/google-oauth-config.js";
import { ensureInstance, getGoogleOAuthMode } from "../../lib/instance-identity.js";
import { exchangeGoogleCode, googleAuthorizeUrl } from "./google.js";
import { completeOrgAdminGoogleLogin } from "./org-admin-relay-login.js";
import { orgAdminAuthCompleteUrl } from "./relay-token.js";

export { placeholderNameFromEmail } from "./display-name.js";

/** Org Admin Google start URL — own OAuth when configured, else shared relay. */
export const instanceGoogleStartUrl = async () => {
  const mode = await getGoogleOAuthMode();

  if (mode === "own") {
    const creds = await getGoogleOAuthConfig();
    if (!creds) {
      return null;
    }
    const state = signGoogleState({ audience: "instance" });
    return googleAuthorizeUrl(creds.clientId, state, instanceGoogleRedirectUri());
  }

  if (!env.googleAuthRelay.url) {
    return null;
  }
  const instance = await ensureInstance();
  const params = new URLSearchParams({
    tenant_id: instance.id,
    tenant_callback: orgAdminAuthCompleteUrl(),
  });
  return `${env.googleAuthRelay.url}/auth/google/start?${params.toString()}`;
};

export const isOrgAdminGoogleAvailable = async () => {
  const mode = await getGoogleOAuthMode();
  if (mode === "own") {
    return Boolean(await getGoogleOAuthConfig());
  }
  return Boolean(env.googleAuthRelay.url && env.googleAuthRelay.issuer);
};

/**
 * Own-OAuth completion path (credentials configured in Google OAuth panel / env).
 * Relays finish via completeOrgAdminRelayLogin → same shared claim helper.
 */
export const completeInstanceGoogle = async (code: string) => {
  const mode = await getGoogleOAuthMode();
  if (mode !== "own") {
    return {
      status: 400 as const,
      message:
        "This organization uses the shared Google auth relay. Open Sign in with Google again.",
    };
  }

  const creds = await getGoogleOAuthConfig();
  if (!creds) {
    return {
      status: 400 as const,
      message: "Google sign-in is not configured for this organization.",
    };
  }

  try {
    const profile = await exchangeGoogleCode(
      code,
      creds.clientId,
      creds.clientSecret,
      instanceGoogleRedirectUri(),
    );
    return await completeOrgAdminGoogleLogin({
      sub: profile.sub,
      email: profile.email,
      firstName: profile.firstName,
      lastName: profile.lastName,
      picture: profile.picture,
    });
  } catch (error) {
    return {
      status: 401 as const,
      message: error instanceof Error ? error.message : "Google sign-in failed.",
    };
  }
};
