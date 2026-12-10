import { describe, expect, it } from "vitest";
import {
  signAuthToken,
  signPlatformEnterToken,
  verifyAuthToken,
  verifyPlatformEnterToken,
} from "./jwt.js";

describe("auth JWTs", () => {
  it("round-trips tokenVersion in the signed payload", () => {
    const token = signAuthToken({
      sub: "user-1",
      email: "user@example.com",
      isPlatformSuperadmin: false,
      tokenVersion: 3,
    });

    expect(verifyAuthToken(token)).toMatchObject({
      sub: "user-1",
      email: "user@example.com",
      isPlatformSuperadmin: false,
      tokenVersion: 3,
    });
  });

  it("round-trips platformEntityAccess on the session JWT", () => {
    const token = signAuthToken({
      sub: "owner-1",
      email: "owner@example.com",
      isPlatformSuperadmin: true,
      tokenVersion: 1,
      platformEntityAccess: { organizationId: "org-42" },
    });

    expect(verifyAuthToken(token)).toMatchObject({
      sub: "owner-1",
      platformEntityAccess: { organizationId: "org-42" },
    });
  });
});

describe("platform enter JWTs", () => {
  it("signs a short-lived enter token that exchange can verify", () => {
    const token = signPlatformEnterToken({
      sub: "owner-1",
      email: "owner@example.com",
      organizationId: "org-42",
      tokenVersion: 2,
    });

    expect(verifyPlatformEnterToken(token)).toMatchObject({
      purpose: "platform_enter",
      sub: "owner-1",
      organizationId: "org-42",
      tokenVersion: 2,
    });
  });

  it("rejects auth tokens that are not platform enter tokens", () => {
    const token = signAuthToken({
      sub: "owner-1",
      email: "owner@example.com",
      isPlatformSuperadmin: true,
      tokenVersion: 1,
    });

    expect(() => verifyPlatformEnterToken(token)).toThrow(/Invalid platform enter token/);
  });
});
