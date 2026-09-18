import type { Organization, User } from "./types";
import { api, clearToken, getToken, setToken } from "./api";
import { applyColorScheme, type ColorScheme } from "./colors";
import { applyPublicBranding } from "./branding";
import { orgSlugFromUser, userOrgPath } from "./org-routes";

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

/** Move a legacy platform-only session out of entity keys so both apps can stay signed in. */
const reclaimPlatformSessionFromOrgKeys = () => {
  if (typeof localStorage === "undefined") {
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
  localStorage.setItem(
    "hrms_user",
    JSON.stringify({ ...user, memberships: user.memberships ?? [] }),
  );
  reconcileStoredOrganization(user);
  window.dispatchEvent(new Event("hrms-auth-change"));
};

/** Drop a stale org id after delete/recreate so the workspace loads the new entity. */
const reconcileStoredOrganization = (user: User) => {
  const memberships = user.memberships ?? [];
  const storedOrg = localStorage.getItem("hrms_org");
  const stillValid = memberships.some((membership) => membership.organization.id === storedOrg);
  if (stillValid) {
    return;
  }
  const nextOrg = memberships[0]?.organization.id;
  if (nextOrg) {
    localStorage.setItem("hrms_org", nextOrg);
  } else {
    localStorage.removeItem("hrms_org");
  }
};

export const readUser = (): User | null => {
  const raw = localStorage.getItem("hrms_user");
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
  localStorage.removeItem("hrms_user");
  localStorage.removeItem("hrms_org");
  void applyPublicBranding();
  window.dispatchEvent(new Event("hrms-auth-change"));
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

export const homePath = (user: User) => {
  const membership = user.memberships?.[0];
  if (membership?.roleSlug === "org_admin") {
    return userOrgPath(user, "overview");
  }
  return userOrgPath(user);
};

export { orgSlugFromUser, userOrgPath };

export const workspaceScheme = (user?: User | null): ColorScheme | null =>
  user?.colorScheme || user?.memberships?.[0]?.organization.colorScheme || null;

export const acceptSession = (token: string, user: User) => {
  clearEntitySignInRequired();
  saveSession(token, user);
  applyColorScheme(workspaceScheme(user));
  return homePath(user);
};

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
  if (!user?.memberships?.[0]) return;
  const next: User = {
    ...user,
    ...(partial.colorScheme ? { colorScheme: partial.colorScheme } : {}),
    memberships: user.memberships.map((membership, index) =>
      index === 0
        ? { ...membership, organization: { ...membership.organization, ...partial } }
        : membership,
    ),
  };
  localStorage.setItem("hrms_user", JSON.stringify(next));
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
