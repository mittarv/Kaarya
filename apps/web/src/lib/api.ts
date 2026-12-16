import { readRequestOrganizationId } from "./org-routes";
import {
  readSessionItem,
  removeSessionItem,
  SESSION_TOKEN_KEY,
  writeSessionItem,
} from "./session-store";

export const getToken = () => readSessionItem(SESSION_TOKEN_KEY);

export const setToken = (token: string) => writeSessionItem(SESSION_TOKEN_KEY, token);

export const clearToken = () => removeSessionItem(SESSION_TOKEN_KEY);

/** Fired when the API reports the signed-in member was offboarded from the entity. */
export const MEMBERSHIP_ENDED_EVENT = "hrms-membership-ended";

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
  field?: string;
  fields?: Record<string, string>;
  dependencies?: {
    employees?: number;
    jobRoles?: number;
    total?: number;
  };
};

export class ApiError extends Error {
  status: number;
  code?: string;
  field?: string;
  fields?: Record<string, string>;
  dependencies?: {
    employees: number;
    jobRoles: number;
    total: number;
  };
  data?: unknown;

  constructor(
    message: string,
    status: number,
    code?: string,
    field?: string,
    fields?: Record<string, string>,
    dependencies?: {
      employees: number;
      jobRoles: number;
      total: number;
    },
    data?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.field = field;
    this.fields = fields;
    this.dependencies = dependencies;
    this.data = data;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const isFormData = typeof FormData !== "undefined" && init.body instanceof FormData;
  // Let the browser set multipart boundaries; JSON is the default for everything else.
  if (!isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  // Avoid conditional GETs: Express ETags can return 304 with an empty body, and
  // fetch treats 304 as not ok — which breaks JSON API clients on remount/refresh.
  headers.set("Cache-Control", "no-cache");
  headers.delete("If-None-Match");
  headers.delete("If-Modified-Since");
  const token = getToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const organizationId = readRequestOrganizationId();
  if (organizationId) {
    headers.set("x-organization-id", organizationId);
  }

  let response: Response;
  try {
    response = await fetch(path, { ...init, headers, cache: "no-store" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new ApiError("Something went wrong. Please try again.", 0, "network_error");
  }

  // Some proxies/browsers still surface 304; force a real body by retrying once.
  if (response.status === 304) {
    headers.delete("If-None-Match");
    headers.delete("If-Modified-Since");
    try {
      response = await fetch(path, { ...init, headers, cache: "reload" });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      throw new ApiError("Something went wrong. Please try again.", 0, "network_error");
    }
  }

  let body: T | ApiErrorBody = {};
  try {
    body = (await response.json()) as T | ApiErrorBody;
  } catch {
    body = {};
  }

  if (!response.ok) {
    const errorBody = body as ApiErrorBody & {
      error?: { message?: string; code?: string };
    };
    const nested = errorBody.error;
    const message =
      response.status === 429
        ? errorBody.message ||
          nested?.message ||
          "Too many attempts. Please try again in a few minutes."
        : response.status >= 500
          ? nested?.message || errorBody.message || "Something went wrong. Please try again."
          : errorBody.message || nested?.message || "Request failed.";
    if (errorBody.code === "membership_ended" && organizationId === readRequestOrganizationId()) {
      window.dispatchEvent(new CustomEvent(MEMBERSHIP_ENDED_EVENT, { detail: message }));
    }
    if (isCurrentSessionExpired(response.status, errorBody.code, token, getToken())) {
      window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT, { detail: message }));
    }
    throw new ApiError(
      message,
      response.status,
      errorBody.code || nested?.code,
      errorBody.field,
      errorBody.fields,
      errorBody.dependencies
        ? {
            employees: Number(errorBody.dependencies.employees ?? 0),
            jobRoles: Number(errorBody.dependencies.jobRoles ?? 0),
            total: Number(errorBody.dependencies.total ?? 0),
          }
        : undefined,
      (errorBody as { data?: unknown }).data,
    );
  }

  return body as T;
}
