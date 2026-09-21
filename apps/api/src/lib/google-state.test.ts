import { describe, expect, it } from "vitest";
import { readGoogleState, signGoogleState } from "./crypto.js";

describe("Google OAuth state", () => {
  it("round-trips instance audience without an organization id", () => {
    const state = signGoogleState({ audience: "instance" });
    expect(readGoogleState(state)).toMatchObject({ audience: "instance" });
  });

  it("still requires orgId for organization sign-in", () => {
    const valid = signGoogleState({ audience: "org", orgId: "org-1" });
    expect(readGoogleState(valid)).toMatchObject({ audience: "org", orgId: "org-1" });
    const missingOrg = signGoogleState({ audience: "org" });
    expect(readGoogleState(missingOrg)).toBeNull();
  });
});
