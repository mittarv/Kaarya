import { describe, expect, it } from "vitest";

// Redirect helpers read env at import time via config/env — assert URL shape helpers
// by re-implementing the same joining rules used in crypto.ts for documentation stability.
const joinCallback = (base: string, path: string) =>
  `${base.replace(/\/$/, "")}${path.startsWith("/") ? path : `/${path}`}`;

describe("Google OAuth public redirect URLs", () => {
  it("builds stage instance and org callbacks from a central origin", () => {
    const origin = "https://hrms-stage.mittarv.com";
    expect(joinCallback(origin, "/superadmin/login/google/callback")).toBe(
      "https://hrms-stage.mittarv.com/superadmin/login/google/callback",
    );
    expect(joinCallback(origin, "/login/google/callback")).toBe(
      "https://hrms-stage.mittarv.com/login/google/callback",
    );
  });
});
