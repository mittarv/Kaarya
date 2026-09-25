import { describe, expect, it } from "vitest";
import { evaluateScheme, isEligible, pickVersionForDate } from "./statutory-calc.js";

describe("isEligible", () => {
  it("passes with no rule", () => {
    expect(isEligible(undefined, 10000)).toEqual({ ok: true });
  });

  it("enforces min and max wage", () => {
    expect(isEligible({ minWage: 15000 }, 10000).ok).toBe(false);
    expect(isEligible({ maxWage: 15000 }, 20000).ok).toBe(false);
    expect(isEligible({ minWage: 10000, maxWage: 50000 }, 20000)).toEqual({ ok: true });
  });

  it("filters employment types", () => {
    expect(isEligible({ employmentTypes: ["full_time"] }, 20000, "contract").ok).toBe(false);
    expect(isEligible({ employmentTypes: ["full_time"] }, 20000, "full_time")).toEqual({
      ok: true,
    });
  });
});

describe("evaluateScheme", () => {
  it("computes contribution percentages with wage ceiling", () => {
    const result = evaluateScheme({
      schemeType: "contribution",
      wageBase: 20000,
      calculationConfig: {
        employeeRate: 12,
        employerRate: 12,
        wageCeiling: 15000,
      },
    });
    expect(result.eligible).toBe(true);
    expect(result.appliedBase).toBe(15000);
    expect(result.employeeAmount).toBe(1800);
    expect(result.employerAmount).toBe(1800);
  });

  it("skips ineligible employees", () => {
    const result = evaluateScheme({
      schemeType: "threshold_contribution",
      wageBase: 10000,
      eligibilityRule: { minWage: 21000 },
      calculationConfig: { employeeRate: 0.75 },
    });
    expect(result.eligible).toBe(false);
    expect(result.employeeAmount).toBe(0);
  });

  it("filing_only never deducts", () => {
    const result = evaluateScheme({
      schemeType: "filing_only",
      wageBase: 50000,
      calculationConfig: { employeeRate: 10 },
    });
    expect(result.eligible).toBe(true);
    expect(result.employeeAmount).toBe(0);
    expect(result.employerAmount).toBe(0);
  });

  it("supports fixed amounts for withholding", () => {
    const result = evaluateScheme({
      schemeType: "withholding_tax",
      wageBase: 80000,
      calculationConfig: { employeeFixed: 2500 },
    });
    expect(result.employeeAmount).toBe(2500);
    expect(result.employerAmount).toBe(0);
  });
});

describe("pickVersionForDate", () => {
  const versions = [
    {
      id: "v1",
      effectiveFrom: new Date("2023-04-01T00:00:00.000Z"),
      effectiveTo: new Date("2024-03-31T00:00:00.000Z"),
    },
    {
      id: "v2",
      effectiveFrom: new Date("2024-04-01T00:00:00.000Z"),
      effectiveTo: null,
    },
  ];

  it("selects historical version for past payroll", () => {
    expect(pickVersionForDate(versions, new Date("2023-06-15T00:00:00.000Z"))?.id).toBe("v1");
  });

  it("selects current open-ended version", () => {
    expect(pickVersionForDate(versions, new Date("2025-01-01T00:00:00.000Z"))?.id).toBe("v2");
  });

  it("returns null when no version covers the date", () => {
    expect(pickVersionForDate(versions, new Date("2020-01-01T00:00:00.000Z"))).toBeNull();
  });
});
