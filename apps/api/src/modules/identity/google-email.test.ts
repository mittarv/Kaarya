import { describe, expect, it } from "vitest";
import { googleEmailIsVerified } from "./google-verified.js";

describe("googleEmailIsVerified", () => {
  it("accepts Google's boolean and string true values", () => {
    expect(googleEmailIsVerified(true)).toBe(true);
    expect(googleEmailIsVerified("true")).toBe(true);
  });

  it("rejects unverified or missing emails", () => {
    expect(googleEmailIsVerified(false)).toBe(false);
    expect(googleEmailIsVerified("false")).toBe(false);
    expect(googleEmailIsVerified(undefined)).toBe(false);
  });
});
