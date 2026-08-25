import type { ApiErrorBody } from "@hrms/types";

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly body: ApiErrorBody,
  ) {
    super(body.message);
    this.name = "ApiRequestError";
  }
}

/**
 * Single entry point for API calls, shared by @hrms/web and @hrms/superadmin.
 *
 * Credentials are always included because auth tokens live in httpOnly cookies
 * rather than in JavaScript-readable storage, which removes the usual XSS
 * token-theft path.
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    ...init,
    credentials: "include",
    headers: { "Content-Type": "application/json", ...init.headers },
  });

  const text = await response.text();
  const payload: unknown = text.length > 0 ? JSON.parse(text) : undefined;

  if (!response.ok) {
    const body = (payload as { error?: ApiErrorBody } | undefined)?.error ?? {
      code: "UNKNOWN",
      message: response.statusText,
    };
    throw new ApiRequestError(response.status, body);
  }

  return payload as T;
}
