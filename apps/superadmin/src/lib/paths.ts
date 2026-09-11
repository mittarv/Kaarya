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
  // Same-origin behind the web app proxy (/god → superadmin).
  return "";
};

export const godPath = (section = "") => {
  const base = "/god";
  if (!section) return `${base}/`;
  return `${base}/${section.replace(/^\/+/, "")}`;
};

export const orgPath = (slug: string, section = "") => {
  const path = section ? `/${slug}/${section.replace(/^\/+/, "")}` : `/${slug}`;
  const origin = webAppOrigin();
  return origin ? `${origin}${path}` : path;
};

/** Company workspace login on the web app (not instance admin). */
export const orgLoginPath = (slug: string) => {
  const path = `/login?org=${encodeURIComponent(slug)}`;
  const origin = webAppOrigin();
  return origin ? `${origin}${path}` : path;
};

export const appRoot = () => "";
