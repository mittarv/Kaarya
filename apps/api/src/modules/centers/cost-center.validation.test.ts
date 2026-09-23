import { describe, expect, it } from "vitest";
import { normalizeCodeKey } from "./centers.shared.js";
import { codeKeyTaken } from "./cost-center.validation.js";

describe("normalizeCodeKey", () => {
  it("normalizes codes for uniqueness comparison", () => {
    expect(normalizeCodeKey(" CC-CLIENT-A ")).toBe("cc-client-a");
    expect(normalizeCodeKey("CC001")).toBe("cc001");
  });

  it("treats differently cased codes as duplicates", () => {
    expect(normalizeCodeKey("Finance")).toBe(normalizeCodeKey(" finance "));
  });
});

describe("codeKeyTaken", () => {
  it("is exported for org-scoped uniqueness checks", () => {
    expect(typeof codeKeyTaken).toBe("function");
  });
});
