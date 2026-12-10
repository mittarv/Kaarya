/** Reserved first path segments — never valid organization slugs. */
export const RESERVED_ORG_SLUGS = new Set([
  "app",
  "god",
  "god-mode",
  "superadmin",
  "landingpage",
  "api",
  "uploads",
  "signup",
  "login",
  "invite",
  "brand",
  "assets",
  "favicon.png",
]);

export const isReservedOrgSlug = (slug: string) =>
  RESERVED_ORG_SLUGS.has(slug.trim().toLowerCase());

export const SUPERADMIN_BASE = "/superadmin";

export const godPath = (section = "") => {
  const base = SUPERADMIN_BASE;
  if (!section) return `${base}/`;
  return `${base}/${section.replace(/^\/+/, "")}`;
};

/** Alias requested for instance superadmin sign-in. */
export const GOD_MODE_LOGIN_PATH = "/god-mode";

export const godLoginPath = (email?: string) => {
  const path = godPath();
  if (!email?.trim()) return path;
  return `${path}?email=${encodeURIComponent(email.trim())}`;
};

export const orgPath = (slug: string, section = "") => {
  const base = `/${slug}`;
  if (!section) return base;
  return `${base}/${section.replace(/^\/+/, "")}`;
};

/** Rewrite catalog /app/* routes to /{slug}/* */
export const rewriteOrgRoute = (slug: string, route: string) => {
  if (route === "/app") return orgPath(slug);
  if (route.startsWith("/app/")) return orgPath(slug, route.slice("/app/".length));
  return route;
};

export const googleCallbackPath = () => "/login/google/callback";
