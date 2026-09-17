/** Local Vite defaults — browser has no Node `process`; override via VITE_WEB_APP_URL. */
const WEB_PORT = "3000";
const SUPERADMIN_PORT = "3001";

/** Origin of the org workspace app when superadmin is on a separate port. */
export const webAppOrigin = () => {
  const fromEnv = (import.meta.env.VITE_WEB_APP_URL as string | undefined)?.replace(/\/$/, "");
  if (fromEnv) return fromEnv;

  if (typeof window === "undefined") return "";

  const { protocol, hostname, port } = window.location;
  // Direct superadmin Vite host (local). Org routes must leave this origin.
  if (port === SUPERADMIN_PORT || port === "3001") {
    return `${protocol}//${hostname}:${WEB_PORT}`;
  }
  // Same-origin behind the web app proxy (/superadmin → superadmin).
  return "";
};

export const SUPERADMIN_BASE = "/superadmin";

export const godPath = (section = "") => {
  const base = SUPERADMIN_BASE;
  if (!section) return `${base}/`;
  return `${base}/${section.replace(/^\/+/, "")}`;
};

/** Absolute URL for platform settings (opens in a new tab from modals). */
export const platformSettingsUrl = (section: string) => {
  const path = godPath(`platform/${section.replace(/^\/+/, "")}`);
  if (typeof window === "undefined") return path;
  return `${window.location.origin}${path}`;
};

export const orgPath = (slug: string, section = "") => {
  const path = section ? `/${slug}/${section.replace(/^\/+/, "")}` : `/${slug}`;
  const origin = webAppOrigin();
  return origin ? `${origin}${path}` : path;
};

export const appRoot = () => "";
