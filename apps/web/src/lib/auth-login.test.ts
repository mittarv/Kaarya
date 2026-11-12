import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { startGoogleLogin } from "./auth.js";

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
});
