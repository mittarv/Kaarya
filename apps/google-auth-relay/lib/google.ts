import { createRemoteJWKSet, jwtVerify } from "jose";

const GOOGLE_JWKS_URL = new URL("https://www.googleapis.com/oauth2/v3/certs");
const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];

// jose caches JWKS with a sensible TTL internally.
const googleJwks = createRemoteJWKSet(GOOGLE_JWKS_URL);

export type GoogleIdProfile = {
  sub: string;
  email: string;
  email_verified: boolean;
  name?: string;
  hd?: string;
};

export const googleAuthorizeUrl = (input: {
  clientId: string;
  redirectUri: string;
  state: string;
}) => {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state: input.state,
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
};

export const exchangeGoogleCode = async (input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}) => {
  const fetchFn = input.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
  });

  const tokenRes = await fetchFn("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const tokenJson = (await tokenRes.json()) as {
    id_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenJson.id_token) {
    throw new Error(
      tokenJson.error_description || tokenJson.error || "Google did not return an id_token.",
    );
  }
  return tokenJson.id_token;
};

export const verifyGoogleIdToken = async (input: {
  idToken: string;
  clientId: string;
  jwks?: ReturnType<typeof createRemoteJWKSet>;
}): Promise<GoogleIdProfile> => {
  const { payload } = await jwtVerify(input.idToken, input.jwks ?? googleJwks, {
    issuer: GOOGLE_ISSUERS,
    audience: input.clientId,
  });

  const sub = payload.sub;
  const email = payload.email;
  const emailVerified = payload.email_verified;
  if (typeof sub !== "string" || typeof email !== "string") {
    throw new Error("Google id_token is missing sub or email.");
  }
  if (emailVerified !== true) {
    throw new Error("Google email is not verified.");
  }

  return {
    sub,
    email: email.toLowerCase().trim(),
    email_verified: true,
    name: typeof payload.name === "string" ? payload.name : undefined,
    hd: typeof payload.hd === "string" ? payload.hd : undefined,
  };
};
