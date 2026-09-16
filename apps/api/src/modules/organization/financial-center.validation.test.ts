import { describe, expect, it } from "vitest";
import { centerKeys, financialCenterBodySchema } from "./financial-center.validation.js";

describe("financialCenterBodySchema", () => {
  it("accepts a valid cost center payload", () => {
    const parsed = financialCenterBodySchema.safeParse({
      name: "Client A Project",
      code: "CC-CLIENT-A",
      budgetAmount: 5000000,
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects missing code", () => {
    const parsed = financialCenterBodySchema.safeParse({ name: "Head Office" });
    expect(parsed.success).toBe(false);
  });
});

describe("centerKeys", () => {
  it("normalizes code keys for uniqueness checks", () => {
    expect(centerKeys("Client A", "CC-001")).toEqual({
      nameKey: "client a",
      codeKey: "cc-001",
    });
  });
});
