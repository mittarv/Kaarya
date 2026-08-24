const TOKEN_KEY = "hrms_token";

export const getToken = () => localStorage.getItem(TOKEN_KEY);

export const setToken = (token: string) => localStorage.setItem(TOKEN_KEY, token);

export const clearToken = () => localStorage.removeItem(TOKEN_KEY);

type ApiError = { success: false; message: string };

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  const token = getToken();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const organizationId = localStorage.getItem("hrms_org");
  if (organizationId) {
    headers.set("x-organization-id", organizationId);
  }

  const response = await fetch(path, { ...init, headers });
  const body = (await response.json()) as T | ApiError;
  if (!response.ok) {
    const message = (body as ApiError).message || "Request failed.";
    throw new Error(message);
  }
  return body as T;
}
