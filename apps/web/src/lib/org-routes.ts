import type { Organization, User } from "./types";
import { isReservedOrgSlug, orgPath, rewriteOrgRoute } from "./paths";
import {
  isTabScopedSession,
  readSessionItem,
  removeSessionItem,
  SESSION_ORG_KEY,
  SESSION_USER_KEY,
  writeSessionItem,
} from "./session-store";

export type UserMembership = NonNullable<User["memberships"]>[number];

export const SELECT_ENTITY_PATH = "/select-entity";

export const readStoredOrganizationId = () => readSessionItem(SESSION_ORG_KEY);

export const writeStoredOrganizationId = (organizationId: string | null) => {
  if (organizationId) {
    writeSessionItem(SESSION_ORG_KEY, organizationId);
  } else {
    removeSessionItem(SESSION_ORG_KEY);
  }
};

export const membershipByOrganizationId = (
  user: User | null | undefined,
  organizationId: string | null | undefined,
) => {
  if (!user?.memberships?.length || !organizationId) {
    return null;
  }
  return user.memberships.find((row) => row.organization.id === organizationId) ?? null;
};

export const membershipBySlug = (
  user: User | null | undefined,
  slug: string | null | undefined,
) => {
  if (!user?.memberships?.length || !slug?.trim()) {
    return null;
  }
  const needle = slug.trim().toLowerCase();
  return user.memberships.find((row) => row.organization.slug.toLowerCase() === needle) ?? null;
};

const entityRouteMembership = (user: User | null | undefined, pathname: string) =>
  membershipBySlug(user, pathname.split("/")[1]);

/** The entity in this tab's URL takes precedence over the shared last-used entity. */
export const readRequestOrganizationId = (
  pathname = typeof window === "undefined" ? "" : window.location.pathname,
) => {
  const stored = readStoredOrganizationId();
  if (isTabScopedSession()) return stored;
  const slug = pathname.split("/")[1];
  if (!slug || isReservedOrgSlug(slug) || pathname === SELECT_ENTITY_PATH) return stored;
  const raw = readSessionItem(SESSION_USER_KEY);
  try {
    const user = raw ? (JSON.parse(raw) as User) : null;
    return membershipBySlug(user, slug)?.organization.id ?? null;
  } catch {
    return null;
  }
};

export const switchableEntityMemberships = (user: User | null | undefined) =>
  isTabScopedSession()
    ? []
    : (user?.memberships ?? []).filter(
        (membership) =>
          membership.membershipId &&
          !membership.accessMode &&
          membership.organization.status.toLowerCase() === "active",
      );

/**
 * A platform-enter tab stays on its target entity. Shared employee sessions
 * prefer the stored real membership and use the picker when still ambiguous.
 */
export const activeMembership = (user: User | null | undefined): UserMembership | null => {
  const memberships = user?.memberships ?? [];
  if (!user || !memberships.length) {
    return null;
  }

  if (isTabScopedSession()) {
    const entered = memberships.find((m) => m.accessMode === "organization_superadmin");
    if (entered) return entered;
  }

  const realMemberships = memberships.filter((m) => m.accessMode !== "organization_superadmin");
  const candidates = realMemberships.length > 0 ? realMemberships : memberships;
  const routeMembership = entityRouteMembership(
    { ...user, memberships: candidates },
    typeof window === "undefined" ? "" : window.location.pathname,
  );
  if (routeMembership) return routeMembership;
  const stored = candidates.find((m) => m.organization.id === readStoredOrganizationId()) ?? null;
  if (stored) {
    return stored;
  }
  if (candidates.length === 1) {
    return candidates[0] ?? null;
  }
  return null;
};

export const needsEntityPicker = (user: User | null | undefined) => {
  const memberships = user?.memberships ?? [];
  return memberships.length > 1 && !activeMembership(user);
};

export const orgSlugFromUser = (user: User | null | undefined) =>
  activeMembership(user)?.organization.slug ?? "";

export const userOrgPath = (user: User | null | undefined, section = "") => {
  const slug = orgSlugFromUser(user);
  return slug ? orgPath(slug, section) : "/";
};

export const membershipOrgPath = (membership: UserMembership, section = "") =>
  orgPath(membership.organization.slug, section);

/** Role-based landing for a chosen membership. */
export const homePathForMembership = (membership: UserMembership) =>
  membership.roleSlug === "org_admin"
    ? membershipOrgPath(membership, "overview")
    : membershipOrgPath(membership);

export const roleLabelForMembership = ({ roleSlug }: UserMembership) => {
  if (roleSlug === "org_admin") return "Administrator";
  if (roleSlug === "member") return "Employee";
  if (roleSlug === "hr") return "HR";
  return roleSlug.replace(/[_-]+/g, " ").replace(/\b\w/g, (first) => first.toUpperCase());
};

export const rewriteNavRoute = (slug: string, route: string) => rewriteOrgRoute(slug, route);

/** `/app/company` → `company` for org URLs */
export const setupStepSection = (href: string) => href.replace(/^\/app\/?/, "");

export type { Organization };
