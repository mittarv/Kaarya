import crypto from "node:crypto";
import { env } from "../../config/env.js";

export const LOGIN_OTP_TTL_MS = 10 * 60 * 1000;
export const LOGIN_OTP_RESEND_MS = 60 * 1000;
export const LOGIN_OTP_MAX_ATTEMPTS = 5;
export const LOGIN_OTP_LENGTH = 6;

export const OTP_MESSAGES = {
  notFound: "No account for that email. Use an invite link if you were invited.",
  instanceAccount: "Organization administrators sign in with email and password at /superadmin.",
  rateLimited: "Too many sign-in codes. Please try again in a few minutes.",
  cooldown: "Wait a moment before requesting another code.",
  mailMissing: "Mail is not configured. Ask your organization administrator to set up SMTP.",
  mailFailed: "Could not send a sign-in code. Check organization mail settings and try again.",
  invalid: "Invalid or expired code.",
  sent: "We sent a sign-in code to your email.",
} as const;

export const loginOtpExpiry = (now = Date.now()) => new Date(now + LOGIN_OTP_TTL_MS);

export const loginOtpResendAt = (createdAt: Date) =>
  new Date(createdAt.getTime() + LOGIN_OTP_RESEND_MS);

export const createLoginOtpCode = () =>
  crypto
    .randomInt(0, 10 ** LOGIN_OTP_LENGTH)
    .toString()
    .padStart(LOGIN_OTP_LENGTH, "0");

export const hashLoginOtp = (email: string, code: string) =>
  crypto.createHmac("sha256", env.jwtSecret).update(`${email}:${code}`).digest("hex");

export const loginOtpMatches = (email: string, code: string, codeHash: string) => {
  const expected = Buffer.from(hashLoginOtp(email, code), "hex");
  const actual = Buffer.from(codeHash, "hex");
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
};

export const isLoginOtpCode = (value: string) =>
  new RegExp(`^\\d{${LOGIN_OTP_LENGTH}}$`).test(value);

export const maskEmail = (email: string) => {
  const [local = "", domain = ""] = email.split("@");
  if (!domain) {
    return email;
  }
  if (local.length <= 2) {
    return `${local[0] ?? ""}*@${domain}`;
  }
  return `${local.slice(0, 2)}${"*".repeat(Math.max(1, local.length - 2))}@${domain}`;
};
