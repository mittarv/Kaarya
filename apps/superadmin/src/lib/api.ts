const TOKEN_KEY = "hrms_instance_token";
const USER_KEY = "hrms_instance_user";
const LEGACY_TOKEN_KEY = "hrms_token";
const LEGACY_USER_KEY = "hrms_user";
const LEGACY_ORG_KEY = "hrms_org";

type StoredUser = { isPlatformSuperadmin?: boolean; memberships?: unknown[] };

/** Move a legacy shared platform session into instance-only keys once. */
export const migrateLegacyInstanceSession = () => {
  if (typeof localStorage === "undefined") {
    return;
  }
  if (localStorage.getItem(TOKEN_KEY)) {
    return;
  }
  const legacyToken = localStorage.getItem(LEGACY_TOKEN_KEY);
  const legacyUserRaw = localStorage.getItem(LEGACY_USER_KEY);
  if (!legacyToken || !legacyUserRaw) {
    return;
  }
  try {
    const user = JSON.parse(legacyUserRaw) as StoredUser;
    // Only reclaim platform-only sessions. Dual-role users keep shared keys for the entity app.
    if (!user.isPlatformSuperadmin || (user.memberships?.length ?? 0) > 0) {
      return;
    }
    localStorage.setItem(TOKEN_KEY, legacyToken);
    localStorage.setItem(USER_KEY, legacyUserRaw);
    // Free the shared keys so the entity app can keep its own session.
    localStorage.removeItem(LEGACY_TOKEN_KEY);
    localStorage.removeItem(LEGACY_USER_KEY);
    localStorage.removeItem(LEGACY_ORG_KEY);
  } catch {
    // Ignore corrupt legacy payloads.
  }
};

migrateLegacyInstanceSession();

export const getToken = () => {
  migrateLegacyInstanceSession();
  return localStorage.getItem(TOKEN_KEY);
};

export const setToken = (token: string) => localStorage.setItem(TOKEN_KEY, token);

export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

export const getStoredUserRaw = () => {
  migrateLegacyInstanceSession();
  return localStorage.getItem(USER_KEY);
};

export const setStoredUserRaw = (raw: string) => localStorage.setItem(USER_KEY, raw);

export const clearStoredUser = () => localStorage.removeItem(USER_KEY);

/** Fired when the API rejects the stored session (expired, revoked, or account gone). */
export const SESSION_EXPIRED_EVENT = "hrms-session-expired";

/** True only for the API's expired-session reply to the session still stored, so a late
 * reply from an older session cannot sign out a newer one. */
export const isCurrentSessionExpired = (
  status: number,
  code: string | undefined,
  sentToken: string | null,
  currentToken: string | null,
) =>
  status === 401 && code === "session_expired" && Boolean(sentToken) && sentToken === currentToken;

type ApiErrorBody = {
  success?: false;
  message?: string;
  code?: string;
};

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
  if (!isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const token = getToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(path, { ...init, headers });
  const body = (await response.json().catch(() => null)) as T | ApiErrorBody | null;
  if (!response.ok) {
    const errorBody = body as ApiErrorBody | null;
    if (isCurrentSessionExpired(response.status, errorBody?.code, token, getToken())) {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
    throw new ApiError(
      errorBody?.message || "The API is unavailable. Please try again shortly.",
      response.status,
      errorBody?.code,
    );
  }
  if (!body && response.status !== 204) {
    throw new ApiError("The API returned an invalid response. Please try again.", response.status);
  }
  return body as T;
}
