import { describe, expect, it } from "vitest";
import { OTP_MESSAGES } from "../identity/login-otp.js";

describe("instance admin password login messaging", () => {
  it("points organization admins to email and password at /superadmin", () => {
    expect(OTP_MESSAGES.instanceAccount).toBe(
      "Organization administrators sign in with email and password at /superadmin.",
    );
  });
});
