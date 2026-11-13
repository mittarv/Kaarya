import { describe, expect, it } from "vitest";
import {
  googleRedirectUri,
  instanceGoogleRedirectUri,
  organizationGoogleRedirectUri,
  readGoogleState,
  signGoogleState,
} from "./crypto.js";

describe("Google OAuth state", () => {
  it("round-trips instance audience without an organization id", () => {
    const state = signGoogleState({ audience: "instance" });
    expect(readGoogleState(state)).toMatchObject({ audience: "instance" });
  });

  it("round-trips instance audience with source web and superadmin", () => {
    const webState = signGoogleState({ audience: "instance", source: "web" });
    expect(readGoogleState(webState)).toMatchObject({ audience: "instance", source: "web" });

    const superState = signGoogleState({ audience: "instance", source: "superadmin" });
    expect(readGoogleState(superState)).toMatchObject({
      audience: "instance",
      source: "superadmin",
    });
  });

  it("still requires orgId for organization sign-in", () => {
    const valid = signGoogleState({ audience: "org", orgId: "org-1", source: "web" });
    expect(readGoogleState(valid)).toMatchObject({
      audience: "org",
      orgId: "org-1",
      source: "web",
    });
    const missingOrg = signGoogleState({ audience: "org" });
    expect(readGoogleState(missingOrg)).toBeNull();
  });

  it("returns appropriate redirect URI based on audience and source", () => {
    expect(googleRedirectUri("instance", "web")).toBe(organizationGoogleRedirectUri());
    expect(googleRedirectUri("instance", "superadmin")).toBe(instanceGoogleRedirectUri());
    expect(googleRedirectUri("org", "web")).toBe(organizationGoogleRedirectUri());
    expect(googleRedirectUri("org", "superadmin")).toBe(instanceGoogleRedirectUri());
    expect(googleRedirectUri("instance")).toBe(instanceGoogleRedirectUri());
    expect(googleRedirectUri("org")).toBe(organizationGoogleRedirectUri());
  });
});
