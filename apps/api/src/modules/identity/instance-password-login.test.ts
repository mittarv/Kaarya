import { describe, expect, it } from "vitest";
import { OTP_MESSAGES } from "../identity/login-otp.js";

describe("instance admin Google-only login messaging", () => {
  it("points platform admins to Google at /superadmin", () => {
    expect(OTP_MESSAGES.instanceAccount).toBe(
      "Platform administrators sign in with Google at /superadmin.",
    );
  });
});
