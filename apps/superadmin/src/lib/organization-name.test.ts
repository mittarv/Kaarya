import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isPlaceholderOrganizationName, needsOrganizationName } from "./organization-name";

describe("needsOrganizationName", () => {
  it("asks the owner to name a new install after Google sign-in", () => {
    assert.equal(isPlaceholderOrganizationName("Organization admin"), true);
    assert.equal(isPlaceholderOrganizationName("  "), true);
    assert.equal(
      needsOrganizationName({
        isPlatformSuperadmin: true,
        isInstanceOwner: true,
        organizationName: "Organization admin",
      }),
      true,
    );
  });

  it("skips the prompt once a real organization name is saved", () => {
    assert.equal(isPlaceholderOrganizationName("Acme Corp"), false);
    assert.equal(
      needsOrganizationName({
        isPlatformSuperadmin: true,
        isInstanceOwner: true,
        organizationName: "Acme Corp",
      }),
      false,
    );
  });

  it("does not ask entity users or staff who cannot edit branding", () => {
    assert.equal(
      needsOrganizationName({
        isPlatformSuperadmin: false,
        organizationName: "Organization admin",
      }),
      false,
    );
    assert.equal(
      needsOrganizationName({
        isPlatformSuperadmin: true,
        isInstanceOwner: false,
        instancePanels: ["email"],
        organizationName: "Organization admin",
      }),
      false,
    );
  });
});
