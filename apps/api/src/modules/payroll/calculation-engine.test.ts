import { describe, expect, it } from "vitest";
import {
  asPayFrequency,
  calculateCompensation,
  evaluatePayrollDeduction,
  roundMoney,
  selectOptionalLines,
  type CalcLineInput,
} from "./calculation-engine.js";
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

  it("does not double-count a Monthly Gross base when parts sum to 100% of it", () => {
    const result = calculateCompensation(204_000, [
      {
        componentId: "gross",
        componentName: "Monthly Gross",
        componentType: "earning",
        calculationMethod: "fixed",
        amount: 204_000,
        taxable: true,
        sortOrder: 1,
      },
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 50,
        referenceComponentId: "gross",
        taxable: true,
        sortOrder: 2,
      },
      {
        componentId: "hra",
        componentName: "HRA",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 40,
        referenceComponentId: "gross",
        taxable: true,
        sortOrder: 3,
      },
      {
        componentId: "allow",
        componentName: "Allowance",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 10,
        referenceComponentId: "gross",
        taxable: true,
        sortOrder: 4,
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.allocationTotal).toBe(204_000);
    expect(result.earningsTotal).toBe(204_000);
  });

  it("does not double-count Monthly Gross even when its % parts are incomplete", () => {
    // Basic 50% of Gross + HRA 40% of Basic — Gross must not be added again.
    const result = calculateCompensation(204_000, [
      {
        componentId: "gross",
        componentName: "Monthly Gross",
        componentType: "earning",
        calculationMethod: "fixed",
        amount: 204_000,
        taxable: true,
        sortOrder: 1,
      },
      {
        componentId: "basic",
        componentName: "Basic Pay",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 50,
        referenceComponentId: "gross",
        taxable: true,
        sortOrder: 2,
      },
      {
        componentId: "hra",
        componentName: "House Rent Allowance",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 40,
        referenceComponentId: "basic",
        taxable: true,
        sortOrder: 3,
      },
      {
        componentId: "special",
        componentName: "Special Allowance",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        taxable: true,
        sortOrder: 4,
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.allocationTotal).toBe(204_000);
    expect(result.earningsTotal).toBe(204_000);
    const byId = Object.fromEntries(result.lines.map((l) => [l.componentId, l.annualAmount]));
    expect(byId.gross).toBe(204_000);
    expect(byId.basic).toBe(102_000);
    expect(byId.hra).toBe(40_800);
    // Gross excluded from allocation; Basic+HRA+Special fill CTC.
    expect(byId.special).toBe(204_000 - 102_000 - 40_800);
  });

  it("still counts Basic when HRA is only a partial % of Basic", () => {
    const result = calculateCompensation(100_000, [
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
    const byId = Object.fromEntries(result.lines.map((l) => [l.componentId, l.annualAmount]));
    expect(byId.basic).toBe(50_000);
    expect(byId.hra).toBe(20_000);
    expect(byId.special).toBe(30_000);
    expect(result.allocationTotal).toBe(100_000);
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
    expect(asPayFrequency("once")).toBe("once");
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

describe("custom_formula components", () => {
  it("PF: min(BASIC*0.12, 21600) is capped at the ₹1,800/month statutory limit", () => {
    const result = calculateCompensation(2_000_000, [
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
        componentId: "pf",
        componentName: "Employee PF",
        componentType: "deduction",
        calculationMethod: "custom_formula",
        formula: "min(BASIC * 0.12, 21600)",
        taxable: false,
        sortOrder: 2,
      },
      {
        componentId: "special",
        componentName: "Special Allowance",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        taxable: true,
        sortOrder: 3,
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = new Map(result.lines.map((l) => [l.componentId, l.annualAmount]));
    // Basic = 1,000,000; PF = min(120,000, 21,600) = 21,600 (₹1,800 a month)
    expect(byId.get("pf")).toBe(21_600);
  });

  it("Gratuity: BASIC * 15 / 26 / 12 is about 4.81% of yearly Basic", () => {
    const result = calculateCompensation(600_000, [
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
        componentId: "gratuity",
        componentName: "Gratuity",
        componentType: "employer_contribution",
        calculationMethod: "custom_formula",
        formula: "BASIC * 15 / 26 / 12",
        taxable: false,
        sortOrder: 2,
      },
      {
        componentId: "special",
        componentName: "Special Allowance",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        taxable: true,
        sortOrder: 3,
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = new Map(result.lines.map((l) => [l.componentId, l.annualAmount]));
    // Basic = 300,000; Gratuity = 300,000 * 15 / 26 / 12 ≈ 14,423.08
    expect(byId.get("gratuity")).toBe(14_423.08);
  });

  it("remaining_of_gross equals remaining_of_ctc when no employer contributions present", () => {
    const makeLines = (method: "remaining_of_gross" | "remaining_of_ctc") => [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning" as const,
        calculationMethod: "percent_of_ctc" as const,
        percent: 50,
        taxable: true,
        sortOrder: 1,
      },
      {
        componentId: "special",
        componentName: "Special Allowance",
        componentType: "earning" as const,
        calculationMethod: method,
        taxable: true,
        sortOrder: 2,
      },
    ];
    const r1 = calculateCompensation(400_000, makeLines("remaining_of_gross"));
    const r2 = calculateCompensation(400_000, makeLines("remaining_of_ctc"));
    expect(r1.ok && r2.ok).toBe(true);
    if (!r1.ok || !r2.ok) return;
    const special1 = r1.lines.find((l) => l.componentId === "special")?.annualAmount;
    const special2 = r2.lines.find((l) => l.componentId === "special")?.annualAmount;
    expect(special1).toBe(special2);
  });

  it("uses employer contributions that are ordered after a GROSS formula", () => {
    const result = calculateCompensation(1_000_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 50,
        taxable: true,
        sortOrder: 0,
      },
      {
        componentId: "allowance",
        componentName: "Gross allowance",
        componentType: "earning",
        calculationMethod: "custom_formula",
        formula: "GROSS * 0.10",
        taxable: true,
        sortOrder: 1,
      },
      {
        componentId: "employer",
        componentName: "Employer PF",
        componentType: "employer_contribution",
        calculationMethod: "fixed",
        amount: 100_000,
        taxable: false,
        sortOrder: 2,
      },
      {
        componentId: "special",
        componentName: "Special Allowance",
        componentType: "earning",
        calculationMethod: "remaining_of_gross",
        taxable: true,
        sortOrder: 3,
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const byId = new Map(result.lines.map((line) => [line.componentId, line.annualAmount]));
    expect(byId.get("allowance")).toBe(90_000);
    expect(byId.get("special")).toBe(310_000);
    expect(result.allocationTotal).toBe(1_000_000);
  });
});

describe("evaluatePayrollDeduction", () => {
  it("resolves a formula by component code when the display name differs", () => {
    const result = evaluatePayrollDeduction({
      annualCtc: 600_000,
      componentName: "Employee PF",
      calculationMethod: "custom_formula",
      formula: "BASIC * 0.12",
      structureLines: [
        {
          componentId: "basic",
          componentName: "Base Salary",
          componentType: "earning",
          code: "BASIC",
          annualAmount: 300_000,
        },
      ],
    });
    expect(result).toEqual({ ok: true, annualAmount: 36_000 });
  });

  it("reports a missing percent reference instead of a zero amount", () => {
    const result = evaluatePayrollDeduction({
      annualCtc: 600_000,
      componentName: "Professional Tax",
      calculationMethod: "percent_of_component",
      percent: 10,
      referenceComponentId: null,
      structureLines: [],
    });
    expect(result.ok).toBe(false);
  });
});

describe("formula self-reference", () => {
  it("rejects a formula that names its own component", () => {
    const result = calculateCompensation(1_200_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        code: "BASIC",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 50,
        taxable: true,
        sortOrder: 1,
      },
      {
        componentId: "special",
        componentName: "Special",
        code: "SPECIAL",
        componentType: "earning",
        calculationMethod: "custom_formula",
        formula: "CTC - BASIC - SPECIAL",
        taxable: true,
        sortOrder: 2,
      },
    ]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("template_circular_reference");
  });
});

describe("selectOptionalLines", () => {
  const lines = (): CalcLineInput[] => [
    {
      componentId: "basic",
      componentName: "Basic",
      code: "BASIC",
      componentType: "earning",
      calculationMethod: "percent_of_ctc",
      percent: 50,
      taxable: true,
      sortOrder: 1,
    },
    {
      componentId: "lunch",
      componentName: "Lunch Allowance",
      code: "LUNCH",
      componentType: "earning",
      calculationMethod: "fixed",
      amount: 24_000,
      taxable: true,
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
  ];

  it("leaves out an optional line that was not chosen and keeps CTC whole", () => {
    const picked = selectOptionalLines(lines(), new Set(["lunch"]), new Set());
    expect(picked.ok).toBe(true);
    if (!picked.ok) return;
    expect(picked.lines.map((l) => l.componentId)).toEqual(["basic", "special"]);
    const calc = calculateCompensation(1_200_000, picked.lines);
    expect(calc.ok && calc.allocationTotal).toBe(1_200_000);
  });

  it("keeps an optional line that was chosen", () => {
    const picked = selectOptionalLines(lines(), new Set(["lunch"]), new Set(["lunch"]));
    expect(picked.ok && picked.lines.length).toBe(3);
  });

  it("refuses an optional balance line", () => {
    const picked = selectOptionalLines(lines(), new Set(["special"]), new Set(["special"]));
    expect(picked.ok).toBe(false);
    if (picked.ok) return;
    expect(picked.code).toBe("optional_component_is_balance");
  });

  it("refuses to leave out an optional line another line is based on", () => {
    const withRef = [
      ...lines(),
      {
        componentId: "meal_tax",
        componentName: "Meal Top-up",
        componentType: "earning" as const,
        calculationMethod: "percent_of_component" as const,
        percent: 10,
        referenceComponentId: "lunch",
        taxable: true,
        sortOrder: 4,
      },
    ];
    const picked = selectOptionalLines(withRef, new Set(["lunch"]), new Set());
    expect(picked.ok).toBe(false);
    if (picked.ok) return;
    expect(picked.code).toBe("optional_component_referenced");
  });

  it("refuses to leave out an optional line a formula names", () => {
    const withFormula = [
      ...lines(),
      {
        componentId: "meal_tax",
        componentName: "Meal Top-up",
        componentType: "earning" as const,
        calculationMethod: "custom_formula" as const,
        formula: "LUNCH * 0.1",
        taxable: true,
        sortOrder: 4,
      },
    ];
    const picked = selectOptionalLines(withFormula, new Set(["lunch"]), new Set());
    expect(picked.ok).toBe(false);
  });
});
