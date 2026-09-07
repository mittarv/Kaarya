import { describe, expect, it } from "vitest";
import { signAuthToken, verifyAuthToken } from "./jwt.js";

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
});
