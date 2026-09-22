import { describe, expect, it } from "vitest";
import { consumeJti, resetJtiStore } from "./jti-store.js";

describe("jti replay store", () => {
  it("accepts a jti once and rejects reuse", () => {
    resetJtiStore();
    expect(consumeJti("jti-1", 60_000)).toBe(true);
    expect(consumeJti("jti-1", 60_000)).toBe(false);
    expect(consumeJti("jti-2", 60_000)).toBe(true);
  });
});
