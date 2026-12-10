import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  GOOGLE_UNREGISTERED_MESSAGE,
  googleSignInFailureMessage,
  startGoogleLogin,
} from "./auth.js";
import { api, ApiError } from "./api.js";

describe("auth login logic & parameters", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("builds query params and requests organization Google sign-in via startGoogleLogin", async () => {
    let capturedUrl = "";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      capturedUrl = String(input);
      return new Response(
        JSON.stringify({
          success: true,
          data: { url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=123" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const url = await startGoogleLogin("org-123", "token-abc", "web");
    assert.equal(url, "https://accounts.google.com/o/oauth2/v2/auth?client_id=123");

    const parsed = new URL(capturedUrl, "http://localhost");
    assert.equal(parsed.pathname, "/api/auth/google/start");
    assert.equal(parsed.searchParams.get("organizationId"), "org-123");
    assert.equal(parsed.searchParams.get("audience"), null);
    assert.equal(parsed.searchParams.get("source"), "web");
    assert.equal(parsed.searchParams.get("inviteToken"), "token-abc");
  });

  it("builds query params and requests instance Google sign-in via startGoogleLogin with source web", async () => {
    let capturedUrl = "";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      capturedUrl = String(input);
      return new Response(
        JSON.stringify({
          success: true,
          data: { url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=456" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const url = await startGoogleLogin(null, undefined, "web");
    assert.equal(url, "https://accounts.google.com/o/oauth2/v2/auth?client_id=456");

    const parsed = new URL(capturedUrl, "http://localhost");
    assert.equal(parsed.pathname, "/api/auth/google/start");
    assert.equal(parsed.searchParams.get("organizationId"), null);
    assert.equal(parsed.searchParams.get("audience"), "instance");
    assert.equal(parsed.searchParams.get("source"), "web");
  });

  it("validates 6-digit OTP formatting", () => {
    const OTP_RE = /^\d{6}$/;
    assert.equal(OTP_RE.test("123456"), true);
    assert.equal(OTP_RE.test("000000"), true);
    assert.equal(OTP_RE.test("12345"), false);
    assert.equal(OTP_RE.test("1234567"), false);
    assert.equal(OTP_RE.test("12a456"), false);
    assert.equal(OTP_RE.test(""), false);
  });

  it("validates work email formatting", () => {
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    assert.equal(EMAIL_RE.test("employee@company.com"), true);
    assert.equal(EMAIL_RE.test("admin.user@sub.domain.co"), true);
    assert.equal(EMAIL_RE.test("invalid-email"), false);
    assert.equal(EMAIL_RE.test("@domain.com"), false);
    assert.equal(EMAIL_RE.test("user@"), false);
  });

  it("preserves response data in ApiError on 429 otp_cooldown", async () => {
    const resendAt = "2026-11-12T10:00:00.000Z";
    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({
          success: false,
          code: "otp_cooldown",
          message: "Wait a moment before requesting another code.",
          data: { resendAt },
        }),
        { status: 429, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    await assert.rejects(
      async () => {
        await api("/api/auth/otp/request", {
          method: "POST",
          body: JSON.stringify({ email: "test@example.com" }),
        });
      },
      (err: unknown) => {
        assert.ok(err instanceof ApiError);
        assert.equal(err.status, 429);
        assert.equal(err.code, "otp_cooldown");
        assert.equal(err.message, "Wait a moment before requesting another code.");
        assert.deepEqual(err.data, { resendAt });
        return true;
      },
    );
  });

  it("formats unrecognized Google accounts with organization guidance while preserving specific errors", () => {
    assert.equal(
      googleSignInFailureMessage("No account for that Google email. Ask your admin for an invite."),
      GOOGLE_UNREGISTERED_MESSAGE,
    );
    assert.equal(
      googleSignInFailureMessage("That Google account is not in this entity."),
      GOOGLE_UNREGISTERED_MESSAGE,
    );
    assert.equal(
      googleSignInFailureMessage(
        "Your access to Acme Corp ended on 12 Nov 2026. Contact your HR team if you need your documents.",
      ),
      "Your access to Acme Corp ended on 12 Nov 2026. Contact your HR team if you need your documents.",
    );
    assert.equal(
      googleSignInFailureMessage("Google sign-in expired. Try again."),
      "Google sign-in expired. Try again.",
    );
    assert.equal(googleSignInFailureMessage(""), GOOGLE_UNREGISTERED_MESSAGE);
  });
});
