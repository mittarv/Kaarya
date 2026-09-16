import { describe, expect, it } from "vitest";
import {
  LOGIN_OTP_RESEND_MS,
  LOGIN_OTP_TTL_MS,
  createLoginOtpCode,
  hashLoginOtp,
  isLoginOtpCode,
  loginOtpExpiry,
  loginOtpMatches,
  loginOtpResendAt,
  maskEmail,
} from "./login-otp.js";

describe("login OTP helpers", () => {
  it("masks most of the local part of an email", () => {
    expect(maskEmail("bhargav@example.com")).toBe("bh*****@example.com");
    expect(maskEmail("ab@example.com")).toBe("a*@example.com");
  });

  it("calculates expiry 10 minutes from now", () => {
    const now = Date.UTC(2026, 8, 16, 12, 0, 0);
    expect(loginOtpExpiry(now).getTime()).toBe(now + LOGIN_OTP_TTL_MS);
  });

  it("calculates resend cooldown from createdAt", () => {
    const createdAt = new Date(Date.UTC(2026, 8, 16, 12, 0, 0));
    expect(loginOtpResendAt(createdAt).getTime()).toBe(createdAt.getTime() + LOGIN_OTP_RESEND_MS);
  });

  it("accepts only 6-digit codes", () => {
    expect(isLoginOtpCode("123456")).toBe(true);
    expect(isLoginOtpCode("000001")).toBe(true);
    expect(isLoginOtpCode("12345")).toBe(false);
    expect(isLoginOtpCode("1234567")).toBe(false);
    expect(isLoginOtpCode("12345a")).toBe(false);
  });

  it("hashes codes with the email so the same digits differ per inbox", () => {
    const first = hashLoginOtp("ada@example.com", "123456");
    const second = hashLoginOtp("grace@example.com", "123456");
    expect(first).toHaveLength(64);
    expect(first).not.toBe(second);
    expect(loginOtpMatches("ada@example.com", "123456", first)).toBe(true);
    expect(loginOtpMatches("ada@example.com", "000000", first)).toBe(false);
  });

  it("creates a 6-digit numeric code", () => {
    const code = createLoginOtpCode();
    expect(isLoginOtpCode(code)).toBe(true);
  });
});
