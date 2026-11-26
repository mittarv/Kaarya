import { env } from "../../config/env.js";
import { decryptSecret, googleRedirectUri } from "../../lib/crypto.js";
import { googleEmailIsVerified } from "./google-verified.js";

/** Google account photo from userinfo or a relay token. Stored on the user at sign-in. */
export const googlePictureUrl = (value: string | null | undefined) => {
  const picture = value?.trim() || "";
  if (!picture.startsWith("https://") || picture.length > 512) return null;
  return picture;
};

export type GoogleProfile = {
  sub: string;
  email: string;
  firstName: string;
  lastName: string;
  picture: string | null;
};

export const exchangeGoogleCode = async (
  code: string,
  clientId: string,
  clientSecretCipher: string,
  redirectUri = googleRedirectUri(),
) => {
  const clientSecret = decryptSecret(clientSecretCipher);
  const body = new URLSearchParams({
    code,
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: "authorization_code",
  });

  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(
      tokenJson.error_description || tokenJson.error || "Google could not issue a token.",
    );
  }

  const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  const profile = (await profileRes.json()) as {
    sub?: string;
    email?: string;
    email_verified?: boolean | string;
    given_name?: string;
    family_name?: string;
    name?: string;
    picture?: string;
  };
  if (!profileRes.ok || !profile.email) {
    throw new Error("Google did not return an email address.");
  }
  if (!profile.sub?.trim()) {
    throw new Error("Google did not return a stable user id.");
  }
  if (!googleEmailIsVerified(profile.email_verified)) {
    throw new Error("Google has not verified that email address.");
  }

  const names = (profile.name || "").split(/\s+/);
  const result: GoogleProfile = {
    sub: profile.sub.trim(),
    email: profile.email.toLowerCase().trim(),
    firstName: profile.given_name?.trim() || names[0] || "Team",
    lastName: profile.family_name?.trim() || names.slice(1).join(" ") || "Member",
    picture: googlePictureUrl(profile.picture),
  };
  return result;
};

export const googleAuthorizeUrl = (
  clientId: string,
  state: string,
  redirectUri = googleRedirectUri(),
) => {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email profile",
    state,
    access_type: "online",
    prompt: "select_account",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
};

export const instanceAppUrl = () => env.appUrl;
