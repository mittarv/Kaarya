import type { Organization, User } from "./types";
import { api, clearToken, getToken, setToken } from "./api";
import { applyColorScheme, type ColorScheme } from "./colors";
import { applyPublicBranding } from "./branding";
import {
  enableTabScopedSession,
  isTabScopedSession,
  readSessionItem,
  removeSessionItem,
  SESSION_USER_KEY,
  writeSessionItem,
} from "./session-store";
import {
  activeMembership,
  homePathForMembership,
  membershipByOrganizationId,
  needsEntityPicker,
  readStoredOrganizationId,
  SELECT_ENTITY_PATH,
  writeStoredOrganizationId,
} from "./org-routes";

export { getToken, clearToken };

export type { User } from "./types";
export {
  activeMembership,
  homePathForMembership,
  membershipByOrganizationId,
  membershipBySlug,
  needsEntityPicker,
  orgSlugFromUser,
  readStoredOrganizationId,
  roleLabelForMembership,
  SELECT_ENTITY_PATH,
  userOrgPath,
  writeStoredOrganizationId,
} from "./org-routes";
export type { UserMembership } from "./org-routes";

type AuthResponse = {
  success: true;
  data: { token: string; user: User; organizationId?: string };
};

type MeResponse = {
  success: true;
  data: User;
};

/** Revalidate switcher options without dropping the current session on a failed request. */
export const refreshEntityMemberships = async () => {
  const token = getToken();
  const { data } = await api<MeResponse>("/api/auth/me");
  if (!token || token !== getToken()) throw new Error("Your session changed. Please try again.");
  saveSession(token, data);
  return data;
};

/** Move a legacy platform-only session out of entity keys so both apps can stay signed in. */
const reclaimPlatformSessionFromOrgKeys = () => {
  if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") {
    return;
  }
  const token = localStorage.getItem("hrms_token");
  const raw = localStorage.getItem("hrms_user");
  if (!token || !raw) {
    return;
  }
  try {
    const user = JSON.parse(raw) as User;
    if (!user.isPlatformSuperadmin || (user.memberships?.length ?? 0) > 0) {
      return;
    }
    if (!localStorage.getItem("hrms_instance_token")) {
      localStorage.setItem("hrms_instance_token", token);
      localStorage.setItem("hrms_instance_user", raw);
    }
    localStorage.removeItem("hrms_token");
    localStorage.removeItem("hrms_user");
    localStorage.removeItem("hrms_org");
  } catch {
    // Ignore corrupt payloads.
  }
};

reclaimPlatformSessionFromOrgKeys();

export const saveSession = (token: string, user: User) => {
  setToken(token);
  writeSessionItem(
    SESSION_USER_KEY,
    JSON.stringify({ ...user, memberships: user.memberships ?? [] }),
  );
  reconcileStoredOrganization(user);
  window.dispatchEvent(new Event("hrms-auth-change"));
};

const reconcileStoredOrganization = (user: User) => {
  const all = user.memberships ?? [];
  const realMemberships = all.filter((m) => m.accessMode !== "organization_superadmin");
  // A tab opened from the platform panel is allowed to stay on that entity,
  // even when the superadmin also has a normal membership somewhere else.
  const memberships = isTabScopedSession() || realMemberships.length === 0 ? all : realMemberships;
  const storedOrg = readStoredOrganizationId();
  const stillValid = memberships.some((membership) => membership.organization.id === storedOrg);
  if (stillValid) {
    return;
  }
  if (memberships.length === 1) {
    writeStoredOrganizationId(memberships[0]!.organization.id);
    return;
  }
  writeStoredOrganizationId(null);
};

export const readUser = (): User | null => {
  const raw = readSessionItem(SESSION_USER_KEY);
  if (!raw) return null;
  try {
    const user = JSON.parse(raw) as User;
    // Platform sessions live under instance keys; ignore legacy shared payloads here.
    if (user.isPlatformSuperadmin && !(user.memberships?.length ?? 0)) {
      return null;
    }
    return user;
  } catch {
    return null;
  }
};

const ENTITY_SIGNIN_SLUG_KEY = "hrms_entity_signin_slug";

export const markEntitySignInRequired = (orgSlug: string) => {
  const slug = orgSlug.trim().toLowerCase();
  if (slug) {
    sessionStorage.setItem(ENTITY_SIGNIN_SLUG_KEY, slug);
  }
};

export const clearEntitySignInRequired = () => {
  sessionStorage.removeItem(ENTITY_SIGNIN_SLUG_KEY);
};

export const isEntitySignInRequired = (orgSlug?: string | null) => {
  const pending = sessionStorage.getItem(ENTITY_SIGNIN_SLUG_KEY)?.trim().toLowerCase() || "";
  if (!pending) {
    return false;
  }
  if (!orgSlug?.trim()) {
    return true;
  }
  return pending === orgSlug.trim().toLowerCase();
};

export const logout = () => {
  clearToken();
  removeSessionItem(SESSION_USER_KEY);
  writeStoredOrganizationId(null);
  void applyPublicBranding();
  window.dispatchEvent(new Event("hrms-auth-change"));
};

const SIGN_IN_NOTICE_KEY = "hrms-signin-notice";

/** Sign out and show `message` on the sign-in page, e.g. after offboarding. */
export const logoutWithNotice = (message: string) => {
  sessionStorage.setItem(SIGN_IN_NOTICE_KEY, message);
  logout();
};

export const takeSignInNotice = () => {
  const message = sessionStorage.getItem(SIGN_IN_NOTICE_KEY) || "";
  sessionStorage.removeItem(SIGN_IN_NOTICE_KEY);
  return message;
};

export type AuthMethodsOrganization = {
  id: string;
  name: string;
  slug: string;
  roleSlug: string;
  googleLoginEnabled: boolean;
  googleClientId: string | null;
};

export type AuthMethods = {
  role: "instance" | "member";
  otp: boolean;
  password: boolean;
  google: boolean;
  organizationId?: string;
  organizationName?: string;
  googleClientId?: string | null;
  multiEntity?: boolean;
  organizations?: AuthMethodsOrganization[];
};

export const lookupAuthMethods = (email: string) =>
  api<{ success: true; data: AuthMethods }>("/api/auth/methods", {
    method: "POST",
    body: JSON.stringify({ email }),
  });

export const requestLoginOtp = (email: string) =>
  api<{
    success: true;
    message: string;
    data: { email: string; expiresAt: string; resendAt: string };
  }>("/api/auth/otp/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });

export const verifyLoginOtp = (email: string, code: string) =>
  api<AuthResponse>("/api/auth/otp/verify", {
    method: "POST",
    body: JSON.stringify({ email, code }),
  });

export const startGoogleLogin = async (
  organizationId?: string | null,
  inviteToken?: string,
  source: "web" | "superadmin" = "web",
) => {
  const query = new URLSearchParams();
  if (organizationId) {
    query.set("organizationId", organizationId);
  } else {
    query.set("audience", "instance");
  }
  query.set("source", source);
  if (inviteToken) {
    query.set("inviteToken", inviteToken);
  }
  const body = await api<{ success: true; data: { url: string; relayContext?: string } }>(
    `/api/auth/google/start?${query.toString()}`,
  );
  if (body.data.relayContext) {
    writeSessionItem(GOOGLE_RELAY_CONTEXT_KEY, body.data.relayContext);
  } else {
    removeSessionItem(GOOGLE_RELAY_CONTEXT_KEY);
  }
  return body.data.url;
};

export const GOOGLE_RELAY_CONTEXT_KEY = "hrms_google_relay_context";

export const readGoogleRelayContext = () => readSessionItem(GOOGLE_RELAY_CONTEXT_KEY);

export const clearGoogleRelayContext = () => removeSessionItem(GOOGLE_RELAY_CONTEXT_KEY);

export const completeGoogleLogin = (code: string, state: string) =>
  api<AuthResponse>("/api/auth/google", {
    method: "POST",
    body: JSON.stringify({ code, state }),
  });

export const completeRelayAuth = (token: string, relayContext?: string) =>
  api<AuthResponse>("/api/auth/complete", {
    method: "POST",
    body: JSON.stringify({ token, ...(relayContext ? { relayContext } : {}) }),
  });

export const selectOrganization = (organizationId: string, user: User = readUser()!) => {
  const membership = membershipByOrganizationId(user, organizationId);
  if (!membership) {
    return SELECT_ENTITY_PATH;
  }
  writeStoredOrganizationId(organizationId);
  applyColorScheme(membership.organization.colorScheme || user.colorScheme);
  window.dispatchEvent(new Event("hrms-auth-change"));
  return homePathForMembership(membership);
};

export const homePath = (user: User) => {
  if (needsEntityPicker(user)) {
    return SELECT_ENTITY_PATH;
  }
  const membership = activeMembership(user);
  if (!membership) {
    return SELECT_ENTITY_PATH;
  }
  return homePathForMembership(membership);
};

export const workspaceScheme = (user?: User | null): ColorScheme | null =>
  activeMembership(user)?.organization.colorScheme || user?.colorScheme || null;

export const acceptSession = (
  token: string,
  user: User,
  options?: { preferredOrganizationId?: string },
) => {
  clearEntitySignInRequired();
  if (options?.preferredOrganizationId) {
    const preferred = membershipByOrganizationId(user, options.preferredOrganizationId);
    if (preferred) {
      writeStoredOrganizationId(preferred.organization.id);
    }
  }
  saveSession(token, user);
  applyColorScheme(workspaceScheme(user));
  return homePath(user);
};

export const hasInstanceSession = () => Boolean(localStorage.getItem("hrms_instance_token"));

/** Persist a platform session without touching the entity session keys. */
export const stashInstanceSession = (token: string, user: User) => {
  localStorage.setItem("hrms_instance_token", token);
  localStorage.setItem(
    "hrms_instance_user",
    JSON.stringify({ ...user, memberships: user.memberships ?? [] }),
  );
};

export const patchStoredOrg = (partial: Partial<Organization>) => {
  const user = readUser();
  const active = activeMembership(user);
  if (!user || !active) return;
  const next: User = {
    ...user,
    ...(partial.colorScheme ? { colorScheme: partial.colorScheme } : {}),
    memberships: (user.memberships ?? []).map((membership) =>
      membership.organization.id === active.organization.id
        ? { ...membership, organization: { ...membership.organization, ...partial } }
        : membership,
    ),
  };
  writeSessionItem(SESSION_USER_KEY, JSON.stringify(next));
};

/** Save an Organization Superadmin session for this tab only (platform "open entity"). */
export const saveTabScopedSession = (token: string, user: User) => {
  enableTabScopedSession();
  clearEntitySignInRequired();
  saveSession(token, user);
};

export const refreshSession = async () => {
  const token = getToken();
  const me = await loadMe();
  if (token && me) {
    saveSession(token, me);
    applyColorScheme(workspaceScheme(me));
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

export const GOOGLE_UNREGISTERED_MESSAGE =
  "This Google account isn't registered with your organization. Please sign in using your registered work email or contact your administrator for access.";

/** Normalizes a Google callback failure into concise message copy for the sign-in failure card. */
export const googleSignInFailureMessage = (raw?: string | null) => {
  const message = raw?.trim() ?? "";
  const lower = message.toLowerCase();
  if (
    lower.includes("no account for that google email") ||
    lower.includes("not in this entity") ||
    lower.includes("isn't recognized") ||
    lower.includes("not recognized") ||
    lower.includes("isn't registered") ||
    lower.includes("not registered")
  ) {
    return GOOGLE_UNREGISTERED_MESSAGE;
  }
  return message || GOOGLE_UNREGISTERED_MESSAGE;
};
