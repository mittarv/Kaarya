import { describe, expect, it } from "vitest";
import { resolveFirstRunGoogleClaim } from "./instance-google-claim.js";

describe("resolveFirstRunGoogleClaim", () => {
  it("refuses an open claim when no owner email was saved", () => {
    const result = resolveFirstRunGoogleClaim({
      ownerEmail: null,
      googleEmail: "owner@example.com",
      existingAccount: false,
    });
    expect(result.ok).toBe(false);
  });

  it("refuses a different Gmail than the named owner", () => {
    const result = resolveFirstRunGoogleClaim({
      ownerEmail: "owner@example.com",
      googleEmail: "other@example.com",
      existingAccount: false,
    });
    expect(result.ok).toBe(false);
  });

  it("refuses promoting an existing account", () => {
    const result = resolveFirstRunGoogleClaim({
      ownerEmail: "owner@example.com",
      googleEmail: "owner@example.com",
      existingAccount: true,
    });
    expect(result.ok).toBe(false);
  });

  it("allows a new matching Google account", () => {
    const result = resolveFirstRunGoogleClaim({
      ownerEmail: "owner@example.com",
      googleEmail: "owner@example.com",
      existingAccount: false,
    });
    expect(result).toEqual({ ok: true });
  });
});
