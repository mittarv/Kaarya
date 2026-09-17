import { isReservedOrgSlug } from "./paths";

/** Slug-shaped first segments only — junk paths should 404, not become orgs. */
export const isPlausibleOrgSlug = (slug: string) =>
  /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug.trim()) && slug.trim().length <= 64;

export type OrgSlugRouteDecision = "allow" | "not_found" | "login";

/**
 * Decide how App should treat /:orgSlug/* before rendering the workspace shell.
 * Reserved / implausible slugs and wrong-org URLs show the branded 404 instead of
 * falling through to a silent home redirect. Anonymous visitors stay on the org
 * URL and see the sign-in screen in place.
 *
 * Platform superadmins also get "login" here: the entity arrow from /god shares
 * the browser session, so we must drop the instance session and let them sign in
 * as an entity user (one account per browser).
 */
export const decideOrgSlugRoute = (input: {
  orgSlug: string | undefined;
  userSlug?: string | null;
  isAuthenticated: boolean;
  isPlatformSuperadmin?: boolean;
}): OrgSlugRouteDecision => {
  const slug = input.orgSlug?.trim() || "";
  if (!slug || isReservedOrgSlug(slug) || !isPlausibleOrgSlug(slug)) {
    return "not_found";
  }
  if (input.isPlatformSuperadmin) {
    return "login";
  }
  if (!input.isAuthenticated) {
    return "login";
  }
  if (input.userSlug && slug.toLowerCase() !== input.userSlug.trim().toLowerCase()) {
    return "not_found";
  }
  return "allow";
};
