import type { Organization, User } from "./types";
import { api, clearToken, getToken, setToken } from "./api";
import { applyColorScheme, resetInstanceTheme, type ColorScheme } from "./colors";
import { godPath } from "./paths";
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

export const saveSession = (token: string, user: User) => {
  setToken(token);
  localStorage.setItem(
    "hrms_user",
    JSON.stringify({ ...user, memberships: user.memberships ?? [] }),
  );
  const firstOrg = user.memberships?.[0]?.organization.id;
  if (firstOrg) {
    localStorage.setItem("hrms_org", firstOrg);
  }
  window.dispatchEvent(new Event("hrms-auth-change"));
};

export const readUser = (): User | null => {
  const raw = localStorage.getItem("hrms_user");
  if (!raw) return null;
  try {
    return JSON.parse(raw) as User;
  } catch {
    return null;
  }
};

export const logout = () => {
  clearToken();
  localStorage.removeItem("hrms_user");
  localStorage.removeItem("hrms_org");
  resetInstanceTheme();
  window.dispatchEvent(new Event("hrms-auth-change"));
};

export const loginRequest = (email: string, password: string) =>
  api<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });

export const registerRequest = (email: string, password: string, organizationName: string) =>
  api<AuthResponse>("/api/auth/register", {
    method: "POST",
    body: JSON.stringify({ email, password, organizationName }),
  });

export type AuthMethods = {
  role: "instance" | "member";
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

export const requestPasswordReset = (email: string) =>
  api<{ success: true; message: string }>("/api/auth/password-reset/request", {
    method: "POST",
    body: JSON.stringify({ email }),
  });

export const loadPasswordReset = (token: string) =>
  api<{ success: true; data: { email: string; expiresAt: string } }>(
    `/api/auth/password-reset/${token}`,
  );

export const completePasswordReset = (token: string, password: string) =>
  api<{ success: true; message: string }>(`/api/auth/password-reset/${token}`, {
    method: "POST",
    body: JSON.stringify({ password }),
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
  if (user.isPlatformSuperadmin) {
    return godPath("platform/overview");
  }
  const membership = user.memberships?.[0];
  if (membership?.roleSlug === "org_admin" && !membership.organization.onboardingComplete) {
    return userOrgPath(user, "onboard");
  }
  if (membership?.roleSlug === "org_admin") {
    return userOrgPath(user, "overview");
  }
  return userOrgPath(user);
};

export { orgSlugFromUser, userOrgPath };

export const workspaceScheme = (user?: User | null): ColorScheme | null =>
  user?.memberships?.[0]?.organization.colorScheme || user?.colorScheme || null;

export const acceptSession = (token: string, user: User) => {
  saveSession(token, user);
  applyColorScheme(workspaceScheme(user));
  return homePath(user);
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
