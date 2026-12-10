import assert from "node:assert/strict";
import { afterEach, before, describe, it } from "node:test";
import type { User } from "./types";
import {
  activeMembership,
  homePathForMembership,
  membershipBySlug,
  needsEntityPicker,
  orgSlugFromUser,
  readRequestOrganizationId,
  roleLabelForMembership,
  SELECT_ENTITY_PATH,
  switchableEntityMemberships,
  writeStoredOrganizationId,
  type UserMembership,
} from "./org-routes";
import { enableTabScopedSession, SESSION_USER_KEY } from "./session-store";

const memory = new Map<string, string>();
const tabMemory = new Map<string, string>();

const storage = (values: Map<string, string>) => ({
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => {
    values.set(key, String(value));
  },
  removeItem: (key: string) => {
    values.delete(key);
  },
});

before(() => {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: storage(memory),
  });
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: storage(tabMemory),
  });
});

afterEach(() => {
  memory.clear();
  tabMemory.clear();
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

const userWith = (...rows: UserMembership[]): User => ({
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

  it("opens the entity selected by a platform handoff even with multiple employee memberships", () => {
    const entered = {
      ...membership("o3", "target-entity", "org_admin"),
      membershipId: null,
      accessMode: "organization_superadmin" as const,
    };
    const user = userWith(
      membership("o1", "acme", "member"),
      membership("o2", "beta", "org_admin"),
      entered,
    );
    enableTabScopedSession();
    writeStoredOrganizationId("o1");

    assert.equal(activeMembership(user), entered);
    assert.equal(needsEntityPicker(user), false);
    assert.equal(homePathForMembership(activeMembership(user)!), "/target-entity/overview");
  });

  it("keeps the real membership active in a shared session", () => {
    const employee = membership("o1", "acme", "member");
    const user = userWith(
      {
        ...membership("o2", "beta", "org_admin"),
        membershipId: null,
        accessMode: "organization_superadmin",
      },
      employee,
    );
    writeStoredOrganizationId("o2");

    assert.equal(activeMembership(user), employee);
    assert.equal(orgSlugFromUser(user), "acme");
  });
});

describe("sidebar entity switching", () => {
  it("uses each tab's entity URL for requests, even after another tab changes the last entity", () => {
    memory.set(
      SESSION_USER_KEY,
      JSON.stringify(
        userWith(membership("o1", "acme", "member"), membership("o2", "beta", "org_admin")),
      ),
    );
    writeStoredOrganizationId("o2");
    assert.equal(readRequestOrganizationId("/acme/attendance"), "o1");
    assert.equal(readRequestOrganizationId("/beta/payroll"), "o2");
    assert.equal(readRequestOrganizationId("/removed-entity/payroll"), null);
    assert.equal(readRequestOrganizationId("/select-entity"), "o2");
  });

  it("offers active real memberships and leaves platform access pinned to its entity", () => {
    const leased = membership("o1", "acme", "member");
    const second = membership("o2", "beta", "org_admin");
    const suspended = membership("o3", "closed", "member");
    suspended.organization.status = "SUSPENDED";
    const user = userWith(leased, second, suspended, {
      ...membership("o4", "handoff", "org_admin"),
      accessMode: "organization_superadmin",
    });
    assert.deepEqual(switchableEntityMemberships(user), [leased, second]);
    enableTabScopedSession();
    writeStoredOrganizationId("o4");
    assert.equal(readRequestOrganizationId("/acme/attendance"), "o4");
    assert.deepEqual(switchableEntityMemberships(user), []);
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
