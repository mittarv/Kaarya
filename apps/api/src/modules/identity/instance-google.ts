import { env } from "../../config/env.js";
import {
  instanceGoogleRedirectUri,
  organizationGoogleRedirectUri,
  signGoogleState,
} from "../../lib/crypto.js";
import { getGoogleOAuthConfig } from "../../lib/google-oauth-config.js";
import { parseOrganizationName, saveInstanceName } from "../../lib/instance-branding.js";
import { ensureInstance, getGoogleOAuthMode, orgAdminExists } from "../../lib/instance-identity.js";
import { exchangeGoogleCode, googleAuthorizeUrl } from "./google.js";
import { completeOrgAdminGoogleLogin } from "./org-admin-relay-login.js";
import { orgAdminAuthCompleteUrl, webAuthCompleteUrl } from "./relay-token.js";

export { placeholderNameFromEmail } from "./display-name.js";

const localRelayHost = (hostname: string) =>
  hostname === "localhost" ||
  hostname === "127.0.0.1" ||
  hostname.endsWith(".ngrok-free.dev") ||
  hostname.endsWith(".ngrok-free.app") ||
  hostname.endsWith(".ngrok.app") ||
  hostname.endsWith(".ngrok.io");

/**
 * The relay binds each tenant id to the first callback it sees, so every callback needs its
 * own id: the employee web sign-in gets `:web`, and local callbacks get `:local`. The
 * superadmin flow keeps the bare instance id so existing bindings stay valid.
 */
const relayTenantId = (
  instanceId: string,
  tenantCallback: string,
  source: InstanceGoogleStartInput["source"],
) => {
  try {
    const hostname = new URL(tenantCallback).hostname;
    const base = source === "web" ? `${instanceId}:web` : instanceId;
    return localRelayHost(hostname) ? `${base}:local` : base;
  } catch {
    return null;
  }
};

export type InstanceGoogleStartInput = {
  organizationName?: string;
  fallbackRelay?: boolean;
  source?: "superadmin" | "web";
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

  const mode = input.fallbackRelay ? "relay" : await getGoogleOAuthMode();

  if (mode === "own") {
    const creds = await getGoogleOAuthConfig();
    if (creds) {
      const state = signGoogleState({ audience: "instance", source: input.source });
      const redirectUri =
        input.source === "web" ? organizationGoogleRedirectUri() : instanceGoogleRedirectUri();
      return {
        ok: true as const,
        url: googleAuthorizeUrl(creds.clientId, state, redirectUri),
        mode,
      };
    }
    // Own mode expected credentials but none are available — fall back to relay.
  }

  if (!env.googleAuthRelay.url) {
    return { ok: false as const, status: 400 as const, message: null as string | null };
  }
  const instance = await ensureInstance();
  const tenantCallback = input.source === "web" ? webAuthCompleteUrl() : orgAdminAuthCompleteUrl();
  const tenantId = relayTenantId(instance.id, tenantCallback, input.source);
  if (!tenantId) {
    return {
      ok: false as const,
      status: 400 as const,
      message: "Organization admin callback URL is not a valid URL.",
    };
  }
  const params = new URLSearchParams({
    tenant_id: tenantId,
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
export const completeInstanceGoogle = async (
  code: string,
  redirectUri: string = instanceGoogleRedirectUri(),
  options: { source?: "superadmin" | "web" } = {},
) => {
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
    const profile = await exchangeGoogleCode(code, creds.clientId, creds.clientSecret, redirectUri);
    return await completeOrgAdminGoogleLogin(
      {
        sub: profile.sub,
        email: profile.email,
        firstName: profile.firstName,
        lastName: profile.lastName,
        picture: profile.picture,
      },
      {
        source:
          options.source ??
          (redirectUri === organizationGoogleRedirectUri() ? "web" : "superadmin"),
      },
    );
  } catch (error) {
    return {
      status: 401 as const,
      message: error instanceof Error ? error.message : "Google sign-in failed.",
    };
  }
};
