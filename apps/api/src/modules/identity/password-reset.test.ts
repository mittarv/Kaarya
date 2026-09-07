import { describe, expect, it } from "vitest";
import { maskEmail, PASSWORD_RESET_TTL_MS, passwordResetExpiry } from "./password-reset.js";

describe("password reset helpers", () => {
  it("masks most of the local part of an email", () => {
    expect(maskEmail("bhargav@example.com")).toBe("bh*****@example.com");
    expect(maskEmail("ab@example.com")).toBe("a*@example.com");
  });

  it("calculates reset expiry 30 minutes from now", () => {
    const now = Date.UTC(2026, 8, 7, 12, 0, 0);
    expect(passwordResetExpiry(now).getTime()).toBe(now + PASSWORD_RESET_TTL_MS);
  });
});
