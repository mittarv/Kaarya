import { describe, expect, it } from "vitest";
import { formatUnits, parseUnits } from "./leave-units.js";
import {
  carryForwardSourceId,
  ledgerAppliesToYear,
  openingBalanceSourceId,
} from "./leave.service.js";

describe("opening leave balances", () => {
  it("builds a stable per-year source id", () => {
    expect(openingBalanceSourceId("mem-1", "type-1", 2026)).toBe("mem-1:type-1:2026");
  });

  it("formats annualAllowance integers as fixed-scale ledger amounts", () => {
    expect(formatUnits(parseUnits(3))).toBe("3.00");
    expect(formatUnits(parseUnits(12))).toBe("12.00");
    expect(formatUnits(parseUnits(0))).toBe("0.00");
  });

  it("builds a stable carry-forward source id", () => {
    expect(carryForwardSourceId("mem-1", "type-1", 2026)).toBe("carry:mem-1:type-1:2026");
  });
});

describe("ledgerAppliesToYear", () => {
  it("scopes opening rows to their calendar year", () => {
    const row = {
      amount: "12.00",
      entryType: "opening",
      effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
      effectiveTo: new Date("2026-12-31T00:00:00.000Z"),
      createdAt: new Date("2026-01-02T00:00:00.000Z"),
    };
    expect(ledgerAppliesToYear(row, 2026)).toBe(true);
    expect(ledgerAppliesToYear(row, 2025)).toBe(false);
  });

  it("attributes request debits to the leave start year", () => {
    const row = {
      amount: "-2.00",
      entryType: "request_debit",
      effectiveFrom: new Date("2026-06-01T00:00:00.000Z"),
      effectiveTo: new Date("2026-06-05T00:00:00.000Z"),
      createdAt: new Date("2026-05-01T00:00:00.000Z"),
    };
    expect(ledgerAppliesToYear(row, 2026)).toBe(true);
    expect(ledgerAppliesToYear(row, 2025)).toBe(false);
  });
});
