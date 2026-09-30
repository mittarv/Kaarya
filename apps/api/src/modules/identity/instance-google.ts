import { env } from "../../config/env.js";
import { instanceGoogleRedirectUri, signGoogleState } from "../../lib/crypto.js";
import { getGoogleOAuthConfig } from "../../lib/google-oauth-config.js";
import { parseOrganizationName, saveInstanceName } from "../../lib/instance-branding.js";
import { ensureInstance, getGoogleOAuthMode, orgAdminExists } from "../../lib/instance-identity.js";
import { exchangeGoogleCode, googleAuthorizeUrl } from "./google.js";
import { completeOrgAdminGoogleLogin } from "./org-admin-relay-login.js";
import { orgAdminAuthCompleteUrl } from "./relay-token.js";

export { placeholderNameFromEmail } from "./display-name.js";

/**
 * The hosted relay already locked this instance id to hrms-dev.mitarv.com.
 * Local and ngrok callbacks need their own binding or that relay rejects them.
 */
const relayTenantId = (instanceId: string, tenantCallback: string) => {
  const host = new URL(tenantCallback).hostname;
  const local =
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.endsWith(".ngrok-free.dev") ||
    host.endsWith(".ngrok-free.app") ||
    host.endsWith(".ngrok.app") ||
    host.endsWith(".ngrok.io");
  return local ? `${instanceId}:local` : instanceId;
};

export type InstanceGoogleStartInput = {
  organizationName?: string;
};

/** Org Admin Google start URL — own OAuth when configured, else shared relay. */
export const instanceGoogleStartUrl = async (input: InstanceGoogleStartInput = {}) => {
  const adminExists = await orgAdminExists();
  const pendingName = input.organizationName?.trim() ?? "";
  // First-run Google does not require a name. The owner sets it after sign-in.
  if (!adminExists && pendingName) {
    const named = parseOrganizationName(pendingName);
    if (!named.ok) {
      return { ok: false as const, status: 400 as const, message: named.message };
    }
    await saveInstanceName(named.name);
  }

  const mode = await getGoogleOAuthMode();

  if (mode === "own") {
    const creds = await getGoogleOAuthConfig();
    if (creds) {
      const state = signGoogleState({ audience: "instance" });
      return {
        ok: true as const,
        url: googleAuthorizeUrl(creds.clientId, state, instanceGoogleRedirectUri()),
        mode,
      };
    }
    // Own mode expected credentials but none are available — fall back to relay.
  }

  if (!env.googleAuthRelay.url) {
    return { ok: false as const, status: 400 as const, message: null as string | null };
  }
  const instance = await ensureInstance();
  const tenantCallback = orgAdminAuthCompleteUrl();
  const params = new URLSearchParams({
    tenant_id: relayTenantId(instance.id, tenantCallback),
    tenant_callback: tenantCallback,
  });
  return {
    ok: true as const,
    url: `${env.googleAuthRelay.url}/auth/google/start?${params.toString()}`,
    mode,
  };
};

export const isOrgAdminGoogleAvailable = async () => {
  if (await getGoogleOAuthConfig()) {
    return true;
  }
  return Boolean(env.googleAuthRelay.url && env.googleAuthRelay.issuer);
};

/**
 * Own-OAuth completion path (credentials configured in Google OAuth panel / env).
 * Relays finish via the same shared claim helper.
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
