import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose";
import { env } from "../../config/env.js";
import { consumeJti } from "../../lib/jti-store.js";
import { splitDisplayName } from "./display-name.js";
import { googlePictureUrl } from "./google.js";

export type RelayProfile = {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
  hd: string | null;
  jti: string;
  source: "superadmin" | "web";
  /** The sign-in this token answers. Null from a relay that does not return one. */
  nonce: string | null;
  /** The callback the relay bound. Null from a relay that does not return one. */
  tenantCallback: string | null;
};

export { splitDisplayName };

const trimSlash = (value: string) => value.replace(/\/$/, "");

export const orgAdminAuthCompleteUrl = () => `${trimSlash(env.SUPERADMIN_APP_URL)}/auth/complete`;

export const orgAdminAuthAudience = () => new URL(env.SUPERADMIN_APP_URL).host;

export const webAuthCompleteUrl = () => `${trimSlash(env.WEB_APP_URL)}/login/google/callback`;

export const webAuthAudience = () => new URL(env.WEB_APP_URL).host;

/** The relay names only the host, so on one shared host it cannot tell the two apps apart. */
export const relayAudienceIsShared = () => orgAdminAuthAudience() === webAuthAudience();

/**
 * The relay stores the callback it was given and does not rewrite it. Kaarya builds
 * that callback with the same trailing-slash trim, so a trailing slash is the only
 * harmless difference a comparison should ignore.
 */
export const relayCallbackMatches = (claim: string, expected: string) =>
  claim.replace(/\/+$/, "") === expected.replace(/\/+$/, "");

export const allowedRelayAudiences = () => {
  const superAudience = orgAdminAuthAudience();
  const webAudience = webAuthAudience();
  return superAudience === webAudience ? superAudience : [superAudience, webAudience];
};

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

const relayJwks = () => {
  if (!env.googleAuthRelay.issuer) {
    throw new Error("GOOGLE_AUTH_RELAY_ISSUER_URL is not configured.");
  }
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${env.googleAuthRelay.issuer}/.well-known/jwks.json`));
  }
  return jwks;
};

/** Test helper */
export const resetRelayJwksCache = () => {
  jwks = null;
};

const readString = (payload: JWTPayload, key: string) => {
  const value = payload[key];
  return typeof value === "string" ? value : null;
};

export const verifyRelayAuthToken = async (token: string): Promise<RelayProfile> => {
  if (!env.googleAuthRelay.issuer) {
    throw new Error("Google auth relay is not configured.");
  }

  const { payload } = await jwtVerify(token, relayJwks(), {
    issuer: env.googleAuthRelay.issuer,
    audience: allowedRelayAudiences(),
    algorithms: ["EdDSA"],
  });

  const sub = payload.sub;
  const email = readString(payload, "email");
  const jti = payload.jti;
  if (!sub || !email || !jti) {
    throw new Error("Relay token is missing required claims.");
  }
  if (payload.email_verified !== true) {
    throw new Error("Relay token email is not verified.");
  }

  // Token lifetime is ~90s; keep jti a little longer to cover clock skew.
  if (!consumeJti(jti, 120_000)) {
    throw new Error("Relay token has already been used.");
  }

  const webAudience = webAuthAudience();
  const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const source: "web" | "superadmin" = audList.includes(webAudience) ? "web" : "superadmin";

  return {
    sub,
    email: email.toLowerCase().trim(),
    emailVerified: true,
    name: readString(payload, "name"),
    picture: googlePictureUrl(readString(payload, "picture")),
    hd: readString(payload, "hd"),
    jti,
    source,
    nonce: readString(payload, "nonce"),
    tenantCallback: readString(payload, "tenant_callback"),
  };
};
