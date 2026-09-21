import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import type { User } from "./types";
import {
  activeMembership,
  homePathForMembership,
  membershipBySlug,
  needsEntityPicker,
  orgSlugFromUser,
  roleLabelForMembership,
  SELECT_ENTITY_PATH,
  writeStoredOrganizationId,
} from "./org-routes";

const memory = new Map<string, string>();

before(() => {
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => {
      memory.set(key, String(value));
    },
    removeItem: (key: string) => {
      memory.delete(key);
    },
    clear: () => memory.clear(),
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage,
  });
});

afterEach(() => {
  memory.clear();
  writeStoredOrganizationId(null);
});

const org = (id: string, slug: string, name = slug) => ({
  id,
  name,
  slug,
  subdomain: slug,
  status: "active",
  colorScheme: { tokens: [] },
});

const membership = (
  organizationId: string,
  slug: string,
  roleSlug: string,
  extras?: Partial<{ isEmployed: boolean; membershipId: string; name: string }>,
) => ({
  membershipId: extras?.membershipId ?? `m-${organizationId}`,
  roleSlug,
  isEmployed: extras?.isEmployed ?? true,
  organization: org(organizationId, slug, extras?.name ?? slug),
});

const userWith = (...rows: ReturnType<typeof membership>[]): User => ({
  id: "u1",
  email: "a@example.com",
  firstName: "A",
  lastName: "B",
  isPlatformSuperadmin: false,
  colorScheme: null,
  memberships: rows,
});

describe("activeMembership", () => {
  it("returns the only membership without a stored org", () => {
    const user = userWith(membership("o1", "acme", "member"));
    assert.equal(activeMembership(user)?.organization.id, "o1");
  });

  it("prefers a valid stored organization when multiple memberships exist", () => {
    const user = userWith(
      membership("o1", "acme", "member"),
      membership("o2", "beta", "org_admin"),
    );
    writeStoredOrganizationId("o2");
    assert.equal(activeMembership(user)?.organization.slug, "beta");
  });

  it("returns null when multiple memberships exist and store is missing", () => {
    const user = userWith(
      membership("o1", "acme", "member"),
      membership("o2", "beta", "org_admin"),
    );
    assert.equal(activeMembership(user), null);
    assert.equal(needsEntityPicker(user), true);
  });
});

describe("homePathForMembership", () => {
  it("sends org admins to overview", () => {
    assert.equal(homePathForMembership(membership("o1", "acme", "org_admin")), "/acme/overview");
  });

  it("sends employed members to My Space", () => {
    assert.equal(homePathForMembership(membership("o1", "acme", "member")), "/acme");
  });
});

describe("orgSlugFromUser / membershipBySlug", () => {
  it("resolves slug from the active membership", () => {
    const user = userWith(
      membership("o1", "acme", "member"),
      membership("o2", "beta", "org_admin"),
    );
    writeStoredOrganizationId("o2");
    assert.equal(orgSlugFromUser(user), "beta");
    assert.equal(membershipBySlug(user, "acme")?.organization.id, "o1");
  });

  it("labels administrator vs employee", () => {
    assert.equal(roleLabelForMembership(membership("o1", "acme", "org_admin")), "Administrator");
    assert.equal(roleLabelForMembership(membership("o1", "acme", "member")), "Employee");
  });
});

describe("SELECT_ENTITY_PATH", () => {
  it("is a stable root path", () => {
    assert.equal(SELECT_ENTITY_PATH, "/select-entity");
  });
});
