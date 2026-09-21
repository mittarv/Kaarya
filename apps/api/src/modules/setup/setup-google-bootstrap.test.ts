import { describe, expect, it } from "vitest";
import { unauthenticatedGoogleBootstrapBlocked } from "./setup-google-bootstrap.js";

describe("unauthenticatedGoogleBootstrapBlocked", () => {
  it("allows the first save when nothing is claimed yet", () => {
    expect(
      unauthenticatedGoogleBootstrapBlocked({
        completed: false,
        ownerEmail: null,
        googleConfigured: false,
      }),
    ).toEqual({ ok: true });
  });

  it("allows completing owner email when Google is already configured", () => {
    expect(
      unauthenticatedGoogleBootstrapBlocked({
        completed: false,
        ownerEmail: null,
        googleConfigured: true,
      }),
    ).toEqual({ ok: true });
  });

  it("rejects overwrites once owner email and Google credentials are saved", () => {
    const result = unauthenticatedGoogleBootstrapBlocked({
      completed: false,
      ownerEmail: "owner@example.com",
      googleConfigured: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(409);
    }
  });

  it("rejects unauthenticated writes after setup is complete", () => {
    const result = unauthenticatedGoogleBootstrapBlocked({
      completed: true,
      ownerEmail: "owner@example.com",
      googleConfigured: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.status).toBe(409);
    }
  });
});
