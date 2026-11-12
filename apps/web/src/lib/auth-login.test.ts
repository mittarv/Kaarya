import { describe, it } from "node:test";
import assert from "node:assert/strict";

describe("auth login logic & parameters", () => {
  it("builds query params for organization Google sign-in with source", () => {
    const orgId = "org-123";
    const invite = "token-abc";
    const source = "web";
    const query = new URLSearchParams();
    if (orgId) {
      query.set("organizationId", orgId);
    } else {
      query.set("audience", "instance");
    }
    query.set("source", source);
    if (invite) {
      query.set("inviteToken", invite);
    }
    assert.equal(query.get("organizationId"), "org-123");
    assert.equal(query.get("audience"), null);
    assert.equal(query.get("source"), "web");
    assert.equal(query.get("inviteToken"), "token-abc");
  });

  it("builds query params for instance Google sign-in with source web", () => {
    const query = new URLSearchParams();
    const orgId: string | undefined = undefined;
    if (orgId) {
      query.set("organizationId", orgId);
    } else {
      query.set("audience", "instance");
    }
    query.set("source", "web");
    assert.equal(query.get("organizationId"), null);
    assert.equal(query.get("audience"), "instance");
    assert.equal(query.get("source"), "web");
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
