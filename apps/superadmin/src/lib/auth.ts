import type { Organization, User } from "./types";
import {
  api,
  clearStoredUser,
  clearToken,
  getStoredUserRaw,
  getToken,
  setStoredUserRaw,
  setToken,
} from "./api";
import { applyPublicBranding } from "./branding";
import { applyColorScheme } from "./colors";
import { needsOrganizationName } from "./organization-name";
import { orgPath } from "./paths";

export { getToken, clearToken };

export type { User } from "./types";

type AuthResponse = {
  success: true;
  data: { token: string; user: User };
};

type MeResponse = {
  success: true;
  data: User;
};

const notifyAuthChange = () => {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event("hrms-auth-change"));
};

export const saveSession = (token: string, user: User) => {
  setToken(token);
  setStoredUserRaw(JSON.stringify({ ...user, memberships: user.memberships ?? [] }));
  notifyAuthChange();
};

export const readUser = (): User | null => {
  const raw = getStoredUserRaw();
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    return null;
  }
};

export const logout = () => {
  clearToken();
  clearStoredUser();
  notifyAuthChange();
};

/** Kept per tab, so two sign-ins open at once cannot answer for each other. */
const RELAY_CONTEXT_KEY = "hrms_superadmin_relay_context";

export const completeRelayAuth = (token: string) => {
  const relayContext = sessionStorage.getItem(RELAY_CONTEXT_KEY) ?? undefined;
  sessionStorage.removeItem(RELAY_CONTEXT_KEY);
  return api<AuthResponse>("/api/auth/complete", {
    method: "POST",
    body: JSON.stringify({ token, relayContext }),
  });
};

export type AuthMethods = {
  role: "instance" | "member";
  otp: boolean;
  password: boolean;
  google: boolean;
  organizationId?: string;
  organizationName?: string;
  googleClientId?: string | null;
};

export const lookupAuthMethods = (email: string) =>
  api<{ success: true; data: AuthMethods }>("/api/auth/methods", {
    method: "POST",
    body: JSON.stringify({ email }),
  });

export const startGoogleLogin = async (organizationId: string, inviteToken?: string) => {
  const query = new URLSearchParams({ organizationId });
  if (inviteToken) {
    query.set("inviteToken", inviteToken);
  }
  const body = await api<{ success: true; data: { url: string } }>(
    `/api/auth/google/start?${query.toString()}`,
  );
  return body.data.url;
};

export const completeGoogleLogin = (code: string, state: string) =>
  api<AuthResponse>("/api/auth/google", {
    method: "POST",
    body: JSON.stringify({ code, state }),
  });

export const startInstanceGoogleLogin = async (input?: {
  organizationName?: string;
  fallbackRelay?: boolean;
}) => {
  const body = await api<{ success: true; data: { url: string; relayContext?: string } }>(
    "/api/auth/google/instance/start",
    {
      method: "POST",
      body: JSON.stringify(input ?? {}),
    },
  );
  if (body.data.relayContext) sessionStorage.setItem(RELAY_CONTEXT_KEY, body.data.relayContext);
  else sessionStorage.removeItem(RELAY_CONTEXT_KEY);
  return body.data.url;
};

export const completeInstanceGoogleLogin = (code: string, state: string) =>
  api<AuthResponse>("/api/auth/google/instance", {
    method: "POST",
    body: JSON.stringify({ code, state }),
  });

export const orgSlugFromUser = (user: User | null | undefined) =>
  user?.memberships?.[0]?.organization.slug ?? "";

export const homePath = (user: User) => {
  if (user.isPlatformSuperadmin) {
    if (needsOrganizationName(user)) return "/organization";
    return "/platform/overview";
  }
  const slug = orgSlugFromUser(user);
  return orgPath(slug);
};

export const acceptSession = (token: string, user: User) => {
  saveSession(token, user);
  if (!user.isPlatformSuperadmin) {
    localStorage.setItem("hrms_token", token);
    localStorage.setItem(
      "hrms_user",
      JSON.stringify({ ...user, memberships: user.memberships ?? [] }),
    );
  }
  void applyPublicBranding(user.colorScheme);
  return homePath(user);
};

export const patchStoredOrg = (partial: Partial<Organization>) => {
  const user = readUser();
  if (!user?.memberships?.[0]) return;
  const next: User = {
    ...user,
    memberships: user.memberships.map((membership, index) =>
      index === 0
        ? { ...membership, organization: { ...membership.organization, ...partial } }
        : membership,
    ),
  };
  setStoredUserRaw(JSON.stringify(next));
  notifyAuthChange();
};

export const refreshSession = async () => {
  const token = getToken();
  const me = await loadMe();
  if (token && me) {
    saveSession(token, me);
    applyColorScheme(me.colorScheme);
  }
  return me;
};

export const loadMe = async () => {
  if (!getToken()) return null;
  try {
    const body = await api<MeResponse>("/api/auth/me");
    return body.data;
  } catch {
    logout();
    return null;
  }
};

export const SUPERADMIN_UNAUTHORIZED_MESSAGE =
  "This Google account isn't authorized to access the Kaarya Superadmin portal. Please sign in using an authorized Superadmin account.";

export const SUPERADMIN_SETUP_FAILED_MESSAGE =
  "Google sign-in worked, but Kaarya couldn't finish creating the owner account. Go back and try again. If it keeps failing, check WEB_APP_URL and SUPERADMIN_APP_URL in your .env file.";

/** Maps Superadmin Google callback failures to concise copy for the failure card. */
export const superadminGoogleFailureMessage = (raw?: string | null, setupDone = true) => {
  const message = raw?.trim() ?? "";
  const lower = message.toLowerCase();
  if (
    !message ||
    lower.includes("isn't a recognized admin") ||
    lower.includes("not a recognized admin") ||
    lower.includes("isn't recognized") ||
    lower.includes("not recognized") ||
    lower.includes("not allowed to manage") ||
    lower.includes("not authorized") ||
    lower.includes("isn't authorized")
  ) {
    /* Before an owner exists no account is authorized yet, so don't blame the account. */
    if (message && !setupDone) return SUPERADMIN_SETUP_FAILED_MESSAGE;
    return SUPERADMIN_UNAUTHORIZED_MESSAGE;
  }
  if (
    lower.includes("already been used") ||
    lower.includes("expired") ||
    lower.includes("relay token")
  ) {
    return "That Google sign-in token is no longer valid. Start again from the sign-in page — links only work once and expire quickly.";
  }
  if (
    lower.includes("did not return a token") ||
    lower.includes("token is required") ||
    lower.includes("did not return a code")
  ) {
    return "No sign-in token came back from Google. Go back and try Sign in with Google again.";
  }
  return message;
};
