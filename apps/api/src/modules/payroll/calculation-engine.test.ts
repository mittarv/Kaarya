import { describe, expect, it } from "vitest";
import { asPayFrequency, calculateCompensation, roundMoney } from "./calculation-engine.js";
import { validateTemplateLines } from "./template-validation.js";

describe("calculation-engine", () => {
  it("rounds half-up to 2dp", () => {
    expect(roundMoney(10.125)).toBe(10.13);
    expect(roundMoney(10.124)).toBe(10.12);
  });

  it("resolves the PRD IC Standard example for ₹8,00,000 CTC", () => {
    // Basic 50% CTC, HRA 40% Basic, Employer PF 12% Basic, Other fixed 48000, Special = remaining
    const result = calculateCompensation(800_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 50,
        taxable: true,
        sortOrder: 1,
      },
      {
        componentId: "hra",
        componentName: "HRA",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 40,
        referenceComponentId: "basic",
        taxable: true,
        sortOrder: 2,
      },
      {
        componentId: "epf",
        componentName: "Employer PF",
        componentType: "employer_contribution",
        calculationMethod: "percent_of_component",
        percent: 12,
        referenceComponentId: "basic",
        taxable: false,
        sortOrder: 3,
      },
      {
        componentId: "other",
        componentName: "Other",
        componentType: "earning",
        calculationMethod: "fixed",
        amount: 48_000,
        taxable: true,
        sortOrder: 4,
      },
      {
        componentId: "special",
        componentName: "Special Allowance",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        taxable: true,
        sortOrder: 5,
      },
    ]);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const byName = Object.fromEntries(result.lines.map((l) => [l.componentName, l.annualAmount]));
    expect(byName.Basic).toBe(400_000);
    expect(byName.HRA).toBe(160_000);
    expect(byName["Employer PF"]).toBe(48_000);
    expect(byName.Other).toBe(48_000);
    expect(byName["Special Allowance"]).toBe(144_000);
    expect(result.allocationTotal).toBe(800_000);
  });

  it("blocks circular percent-of-component references", () => {
    const result = calculateCompensation(100_000, [
      {
        componentId: "a",
        componentName: "A",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 50,
        referenceComponentId: "b",
        taxable: true,
        sortOrder: 1,
      },
      {
        componentId: "b",
        componentName: "B",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 50,
        referenceComponentId: "a",
        taxable: true,
        sortOrder: 2,
      },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("template_circular_reference");
  });

  it("excludes deductions from CTC allocation remaining", () => {
    const result = calculateCompensation(100_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 60,
        taxable: true,
        sortOrder: 1,
      },
      {
        componentId: "epf_emp",
        componentName: "Employee PF",
        componentType: "deduction",
        calculationMethod: "percent_of_component",
        percent: 12,
        referenceComponentId: "basic",
        taxable: false,
        sortOrder: 2,
      },
      {
        componentId: "special",
        componentName: "Special",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        taxable: true,
        sortOrder: 3,
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.lines.find((l) => l.componentId === "special")?.annualAmount).toBe(40_000);
    expect(result.allocationTotal).toBe(100_000);
    expect(result.deductionsTotal).toBe(7_200);
  });
});

describe("template-validation", () => {
  it("requires at least one earning", () => {
    const result = validateTemplateLines([
      {
        componentId: "epf",
        componentName: "Employer PF",
        componentType: "employer_contribution",
        componentStatus: "active",
        calculationMethod: "fixed",
        amount: 1000,
        taxable: false,
        sortOrder: 1,
      },
    ]);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.code === "template_missing_earnings")).toBe(true);
  });

  it("flags inactive components when required", () => {
    const result = validateTemplateLines([
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        componentStatus: "inactive",
        calculationMethod: "percent_of_ctc",
        percent: 100,
        taxable: true,
        sortOrder: 1,
      },
    ]);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.code === "template_component_inactive")).toBe(true);
  });

  it("treats unknown pay frequencies as monthly", () => {
    expect(asPayFrequency("yearly")).toBe("yearly");
    expect(asPayFrequency("half_yearly")).toBe("half_yearly");
    expect(asPayFrequency("weekly")).toBe("monthly");
    expect(asPayFrequency(null)).toBe("monthly");
  });

  it("keeps each line's pay frequency in the result", () => {
    const result = calculateCompensation(100_000, [
      {
        componentId: "bonus",
        componentName: "Bonus",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 100,
        taxable: true,
        payFrequency: "yearly",
        sortOrder: 0,
      },
    ]);
    expect(result.ok && result.lines[0]?.payFrequency).toBe("yearly");
  });
});
