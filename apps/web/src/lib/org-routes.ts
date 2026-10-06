import type { Organization, User } from "./types";
import { orgPath, rewriteOrgRoute } from "./paths";

export type UserMembership = NonNullable<User["memberships"]>[number];

export const SELECT_ENTITY_PATH = "/select-entity";

export const readStoredOrganizationId = () => {
  try {
    if (typeof localStorage === "undefined" || typeof localStorage.getItem !== "function") {
      return null;
    }
    return localStorage.getItem("hrms_org");
  } catch {
    return null;
  }
};

export const writeStoredOrganizationId = (organizationId: string | null) => {
  try {
    if (typeof localStorage === "undefined" || typeof localStorage.setItem !== "function") {
      return;
    }
    if (organizationId) {
      localStorage.setItem("hrms_org", organizationId);
    } else if (typeof localStorage.removeItem === "function") {
      localStorage.removeItem("hrms_org");
    }
  } catch {
    // Ignore missing or restricted storage (tests / private mode).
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

/**
 * Prefer the stored org when still valid. With exactly one membership, use it.
 * With multiple and no valid store, return null so the picker can run.
 *
 * Synthetic platform-enter memberships (accessMode === "organization_superadmin")
 * are excluded when the user also has real memberships, preventing cross-tab
 * token overwrites from routing an employee session to the org_admin path.
 */
export const activeMembership = (user: User | null | undefined): UserMembership | null => {
  const memberships = user?.memberships ?? [];
  if (!memberships.length) {
    return null;
  }
  // Prefer real memberships when they exist alongside synthetic platform ones.
  const realMemberships = memberships.filter((m) => m.accessMode !== "organization_superadmin");
  const candidates = realMemberships.length > 0 ? realMemberships : memberships;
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

export const roleLabelForMembership = (membership: UserMembership) =>
  membership.roleSlug === "org_admin" ? "Administrator" : "Employee";

export const rewriteNavRoute = (slug: string, route: string) => rewriteOrgRoute(slug, route);

/** `/app/company` → `company` for org URLs */
export const setupStepSection = (href: string) => href.replace(/^\/app\/?/, "");

export type { Organization };
