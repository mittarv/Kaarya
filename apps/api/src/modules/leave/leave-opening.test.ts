import { describe, expect, it } from "vitest";
import { formatUnits, parseUnits } from "./leave-units.js";
import { openingBalanceSourceId } from "./leave.service.js";

describe("opening leave balances", () => {
  it("builds a stable per-year source id", () => {
    expect(openingBalanceSourceId("mem-1", "type-1", 2026)).toBe("mem-1:type-1:2026");
  });

  it("formats annualAllowance integers as fixed-scale ledger amounts", () => {
    expect(formatUnits(parseUnits(3))).toBe("3.00");
    expect(formatUnits(parseUnits(12))).toBe("12.00");
    expect(formatUnits(parseUnits(0))).toBe("0.00");
  });
});
