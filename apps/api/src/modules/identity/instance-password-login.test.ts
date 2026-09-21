import { describe, expect, it } from "vitest";
import { OTP_MESSAGES } from "../identity/login-otp.js";

describe("instance admin password login messaging", () => {
  it("points platform admins to email and password at /superadmin", () => {
    expect(OTP_MESSAGES.instanceAccount).toBe(
      "Platform administrators sign in with email and password at /superadmin.",
    );
  });
});
