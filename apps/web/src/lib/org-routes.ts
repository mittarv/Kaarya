import type { User } from "./types";
import { orgPath, rewriteOrgRoute } from "./paths";

export const orgSlugFromUser = (user: User | null | undefined) =>
  user?.memberships?.[0]?.organization.slug ?? "";

export const userOrgPath = (user: User | null | undefined, section = "") => {
  const slug = orgSlugFromUser(user);
  return slug ? orgPath(slug, section) : "/";
};

export const rewriteNavRoute = (slug: string, route: string) => rewriteOrgRoute(slug, route);

/** `/app/company` → `company` for org URLs */
export const setupStepSection = (href: string) => href.replace(/^\/app\/?/, "");
