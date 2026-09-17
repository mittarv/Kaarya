import type { Organization, User } from "./types";
import { api, clearToken, getToken, setToken } from "./api";
import { applyColorScheme } from "./colors";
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
};

export const loginRequest = (email: string, password: string) =>
  api<AuthResponse>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });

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

export const startInstanceGoogleLogin = async () => {
  const body = await api<{ success: true; data: { url: string } }>(
    "/api/auth/google/instance/start",
  );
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
    const first = user.instancePanels?.[0] || "overview";
    return first === "uam" ? "/platform/uam" : `/platform/${first}`;
  }
  const slug = orgSlugFromUser(user);
  const membership = user.memberships?.[0];
  if (membership?.roleSlug === "org_admin" && !membership.organization.onboardingComplete) {
    return orgPath(slug, "onboard");
  }
  return orgPath(slug);
};

export const acceptSession = (token: string, user: User) => {
  saveSession(token, user);
  applyColorScheme(user.colorScheme || user.memberships?.[0]?.organization.colorScheme);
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
  localStorage.setItem("hrms_user", JSON.stringify(next));
};

export const refreshSession = async () => {
  const token = getToken();
  const me = await loadMe();
  if (token && me) {
    saveSession(token, me);
    applyColorScheme(me.colorScheme || me.memberships?.[0]?.organization.colorScheme);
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
