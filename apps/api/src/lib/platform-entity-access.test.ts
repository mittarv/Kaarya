import { describe, expect, it } from "vitest";
import {
  ORGANIZATION_SUPERADMIN_ACCESS_MODE,
  platformEnterUrl,
  serializeSyntheticPlatformMembership,
} from "./platform-entity-access.js";

describe("serializeSyntheticPlatformMembership", () => {
  it("builds an org_admin synthetic membership without a membership id", () => {
    expect(
      serializeSyntheticPlatformMembership({
        id: "org-1",
        name: "Acme",
        slug: "acme",
        subdomain: "acme",
        status: "ACTIVE",
        logoUrl: null,
      }),
    ).toEqual({
      membershipId: null,
      roleSlug: "org_admin",
      isEmployed: false,
      accessMode: ORGANIZATION_SUPERADMIN_ACCESS_MODE,
      organization: {
        id: "org-1",
        name: "Acme",
        slug: "acme",
        subdomain: "acme",
        status: "ACTIVE",
        logoUrl: null,
        colorScheme: null,
      },
    });
  });
});

describe("platformEnterUrl", () => {
  it("points at the entity overview with a platform_enter query", () => {
    const url = new URL(platformEnterUrl("acme", "enter-token"));
    expect(url.pathname).toBe("/acme/overview");
    expect(url.searchParams.get("platform_enter")).toBe("enter-token");
  });
});
