import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  fixedTemplateCtc,
  previewCompensation,
  representativeVariableCtc,
  roundMoney,
} from "./salary-structure-preview";

describe("salary-structure-preview", () => {
  it("rounds half-up to 2dp", () => {
    assert.equal(roundMoney(10.125), 10.13);
    assert.equal(roundMoney(10.124), 10.12);
  });

  it("resolves remaining CTC after percent-of-component lines", () => {
    const result = previewCompensation(800_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 50,
        sortOrder: 1,
      },
      {
        componentId: "hra",
        componentName: "HRA",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 40,
        referenceComponentId: "basic",
        sortOrder: 2,
      },
      {
        componentId: "epf",
        componentName: "Employer PF",
        componentType: "employer_contribution",
        calculationMethod: "percent_of_component",
        percent: 12,
        referenceComponentId: "basic",
        sortOrder: 3,
      },
      {
        componentId: "other",
        componentName: "Other",
        componentType: "earning",
        calculationMethod: "fixed",
        amount: 48_000,
        sortOrder: 4,
      },
      {
        componentId: "special",
        componentName: "Special Allowance",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        sortOrder: 5,
      },
    ]);

    assert.equal(result.ok, true);
    if (!result.ok) return;

    const byName = Object.fromEntries(result.lines.map((l) => [l.componentName, l.annualAmount]));
    assert.equal(byName.Basic, 400_000);
    assert.equal(byName.HRA, 160_000);
    assert.equal(byName["Employer PF"], 48_000);
    assert.equal(byName.Other, 48_000);
    assert.equal(byName["Special Allowance"], 144_000);
    assert.equal(result.allocationTotal, 800_000);
    assert.equal(result.status, "balanced");
  });

  it("excludes deductions from CTC allocation", () => {
    const result = previewCompensation(100_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 100,
        sortOrder: 1,
      },
      {
        componentId: "pf",
        componentName: "PF",
        componentType: "deduction",
        calculationMethod: "percent_of_component",
        percent: 12,
        referenceComponentId: "basic",
        sortOrder: 2,
      },
    ]);

    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.allocationTotal, 100_000);
    assert.equal(result.deductionsTotal, 12_000);
    assert.equal(result.status, "balanced");
  });

  it("blocks circular percent-of-component references", () => {
    const result = previewCompensation(100_000, [
      {
        componentId: "a",
        componentName: "A",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 10,
        referenceComponentId: "b",
        sortOrder: 1,
      },
      {
        componentId: "b",
        componentName: "B",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 10,
        referenceComponentId: "a",
        sortOrder: 2,
      },
    ]);

    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "template_circular_reference");
  });

  it("rejects negative custom_formula results like the API", () => {
    const result = previewCompensation(100_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 50,
        sortOrder: 1,
      },
      {
        componentId: "bad",
        componentName: "Bad formula",
        componentType: "earning",
        calculationMethod: "custom_formula",
        formula: "BASIC - CTC",
        code: "BAD",
        sortOrder: 2,
      },
      {
        componentId: "special",
        componentName: "Special",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        sortOrder: 3,
      },
    ]);

    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "formula_negative");
  });

  it("rejects negative Remaining CTC", () => {
    const result = previewCompensation(100_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "fixed",
        amount: 120_000,
        sortOrder: 1,
      },
      {
        componentId: "special",
        componentName: "Special",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        sortOrder: 2,
      },
    ]);

    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "template_remaining_negative");
  });

  it("requires a positive sample CTC", () => {
    const result = previewCompensation(0, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 100,
        sortOrder: 1,
      },
    ]);
    assert.equal(result.ok, false);
    if (result.ok) return;
    assert.equal(result.code, "invalid_ctc");
  });

  it("does not double-count Monthly Gross when its % parts are incomplete", () => {
    const result = previewCompensation(204_000, [
      {
        componentId: "gross",
        componentName: "Monthly Gross",
        componentType: "earning",
        calculationMethod: "fixed",
        amount: 204_000,
        sortOrder: 1,
      },
      {
        componentId: "basic",
        componentName: "Basic Pay",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 50,
        referenceComponentId: "gross",
        sortOrder: 2,
      },
      {
        componentId: "hra",
        componentName: "House Rent Allowance",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 40,
        referenceComponentId: "basic",
        sortOrder: 3,
      },
      {
        componentId: "special",
        componentName: "Special Allowance",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        sortOrder: 4,
      },
    ]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.allocationTotal, 204_000);
    assert.equal(result.earningsTotal, 204_000);
    const byId = Object.fromEntries(result.lines.map((l) => [l.componentId, l.annualAmount]));
    assert.equal(byId.gross, 204_000);
    assert.equal(byId.basic, 102_000);
    assert.equal(byId.hra, 40_800);
    assert.equal(byId.special, 204_000 - 102_000 - 40_800);
  });

  it("exposes REF from referenceComponentId in custom formulas", () => {
    const result = previewCompensation(100_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning",
        calculationMethod: "fixed",
        amount: 60_000,
        sortOrder: 1,
      },
      {
        componentId: "allow",
        componentName: "Allowance",
        componentType: "earning",
        calculationMethod: "custom_formula",
        formula: "REF * 0.5",
        referenceComponentId: "basic",
        sortOrder: 2,
      },
      {
        componentId: "special",
        componentName: "Special",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        sortOrder: 3,
      },
    ]);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const allow = result.lines.find((l) => l.componentId === "allow");
    assert.equal(allow?.annualAmount, 30_000);
  });

  it("works out the CTC of a template made only of fixed amounts", () => {
    const fixedLines = [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning" as const,
        calculationMethod: "fixed" as const,
        amount: 400_000,
        sortOrder: 1,
      },
      {
        componentId: "hra",
        componentName: "HRA",
        componentType: "earning" as const,
        calculationMethod: "percent_of_component" as const,
        percent: 50,
        referenceComponentId: "basic",
        sortOrder: 2,
      },
      {
        componentId: "epf",
        componentName: "Employer PF",
        componentType: "employer_contribution" as const,
        calculationMethod: "fixed" as const,
        amount: 21_600,
        sortOrder: 3,
      },
      {
        componentId: "pt",
        componentName: "Professional tax",
        componentType: "deduction" as const,
        calculationMethod: "fixed" as const,
        amount: 2_400,
        sortOrder: 4,
      },
    ];
    assert.equal(fixedTemplateCtc(fixedLines), 621_600);
    assert.equal(
      fixedTemplateCtc([
        ...fixedLines,
        {
          componentId: "special",
          componentName: "Special allowance",
          componentType: "earning",
          calculationMethod: "remaining_of_ctc",
          sortOrder: 5,
        },
      ]),
      null,
    );
    assert.equal(fixedTemplateCtc([]), null);
  });

  it("keeps a formula that does not use CTC in the fixed total", () => {
    assert.equal(
      fixedTemplateCtc([
        {
          componentId: "basic",
          componentName: "Basic",
          componentType: "earning",
          calculationMethod: "fixed",
          amount: 100_000,
          sortOrder: 1,
        },
        {
          componentId: "gratuity",
          componentName: "Gratuity",
          componentType: "employer_contribution",
          calculationMethod: "custom_formula",
          formula: "basic * 0.0481",
          sortOrder: 2,
        },
      ]),
      104_810,
    );
  });

  it("previews Remaining CTC when fixed earnings exceed 1 lakh", () => {
    const lines = [
      {
        componentId: "basic",
        componentName: "Basic",
        componentType: "earning" as const,
        calculationMethod: "fixed" as const,
        amount: 200_000,
        sortOrder: 1,
      },
      {
        componentId: "special",
        componentName: "Special allowance",
        componentType: "earning" as const,
        calculationMethod: "remaining_of_ctc" as const,
        sortOrder: 2,
      },
    ];
    const ctc = representativeVariableCtc(lines);
    assert.ok(ctc !== null && ctc >= 200_000);
    const preview = previewCompensation(ctc!, lines);
    assert.equal(preview.ok, true);
    if (!preview.ok) return;
    assert.equal(preview.status, "balanced");
    assert.equal(previewCompensation(100_000, lines).ok, false);
  });

  it("does not invent a total when a formula uses CTC", () => {
    assert.equal(
      fixedTemplateCtc([
        {
          componentId: "basic",
          componentName: "Basic",
          componentType: "earning",
          calculationMethod: "custom_formula",
          formula: "ctc * 0.5",
          sortOrder: 1,
        },
      ]),
      null,
    );
  });
});

describe("formula self-reference", () => {
  it("rejects a formula that names its own component", () => {
    const result = previewCompensation(1_200_000, [
      {
        componentId: "basic",
        componentName: "Basic",
        code: "BASIC",
        componentType: "earning",
        calculationMethod: "percent_of_ctc",
        percent: 50,
        sortOrder: 1,
      },
      {
        componentId: "special",
        componentName: "Special",
        code: "SPECIAL",
        componentType: "earning",
        calculationMethod: "custom_formula",
        formula: "CTC - BASIC - SPECIAL",
        sortOrder: 2,
      },
    ]);
    assert.equal(result.ok, false);
    assert.equal(!result.ok && result.code, "template_circular_reference");
  });
});
