import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decideOrgSlugRoute, isPlausibleOrgSlug } from "./org-slug-route";

describe("isPlausibleOrgSlug", () => {
  it("accepts simple org slugs", () => {
    assert.equal(isPlausibleOrgSlug("test-01"), true);
    assert.equal(isPlausibleOrgSlug("mittarv"), true);
  });

  it("rejects reserved-looking junk and invalid shapes", () => {
    assert.equal(isPlausibleOrgSlug("foo_bar"), false);
    assert.equal(isPlausibleOrgSlug("-leading"), false);
    assert.equal(isPlausibleOrgSlug(""), false);
  });
});

describe("decideOrgSlugRoute", () => {
  it("returns not_found for reserved first segments so the branded 404 can render", () => {
    assert.equal(decideOrgSlugRoute({ orgSlug: "brand", isAuthenticated: false }), "not_found");
    assert.equal(
      decideOrgSlugRoute({ orgSlug: "signup", isAuthenticated: true, userSlug: "acme" }),
      "not_found",
    );
  });

  it("returns not_found for implausible slugs instead of treating them as orgs", () => {
    assert.equal(
      decideOrgSlugRoute({ orgSlug: "not a slug", isAuthenticated: false }),
      "not_found",
    );
  });

  it("keeps anonymous users on login for plausible org URLs", () => {
    assert.equal(decideOrgSlugRoute({ orgSlug: "test-01", isAuthenticated: false }), "login");
  });

  it("returns not_found when the URL slug is not the signed-in org", () => {
    assert.equal(
      decideOrgSlugRoute({
        orgSlug: "other-co",
        isAuthenticated: true,
        userSlug: "test-01",
      }),
      "not_found",
    );
  });

  it("allows the member org workspace", () => {
    assert.equal(
      decideOrgSlugRoute({
        orgSlug: "test-01",
        isAuthenticated: true,
        userSlug: "test-01",
      }),
      "allow",
    );
  });

  it("sends platform superadmins to entity login instead of bouncing back to /god", () => {
    assert.equal(
      decideOrgSlugRoute({
        orgSlug: "test-mitarv",
        isAuthenticated: true,
        isPlatformSuperadmin: true,
        userSlug: null,
      }),
      "login",
    );
  });
});
