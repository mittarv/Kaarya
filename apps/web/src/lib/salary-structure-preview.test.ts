import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { previewCompensation, roundMoney } from "./salary-structure-preview";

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
});
