import { describe, expect, it } from "vitest";
import { checkFormula, evaluateFormula, formulaReferences } from "./formula-eval.js";

describe("evaluateFormula", () => {
  it("evaluates a simple arithmetic expression", () => {
    const result = evaluateFormula("100 * 0.5", {});
    expect(result).toEqual({ ok: true, value: 50 });
  });

  it("treats a minus between a name and a number as subtraction", () => {
    const result = evaluateFormula("BASIC-100", { BASIC: 300_000 });
    expect(result).toEqual({ ok: true, value: 299_900 });
  });

  it("resolves a named variable", () => {
    const result = evaluateFormula("BASIC * 0.12", { BASIC: 300_000 });
    expect(result).toEqual({ ok: true, value: 36_000 });
  });

  it("evaluates min() and applies the cap", () => {
    const result = evaluateFormula("min(BASIC * 0.12, 36000)", { BASIC: 500_000 });
    expect(result).toEqual({ ok: true, value: 36_000 });
  });

  it("min() returns the smaller arg when below the cap", () => {
    const result = evaluateFormula("min(BASIC * 0.12, 36000)", { BASIC: 100_000 });
    expect(result).toEqual({ ok: true, value: 12_000 });
  });

  it("evaluates max()", () => {
    const result = evaluateFormula("max(100, 200)", {});
    expect(result).toEqual({ ok: true, value: 200 });
  });

  it("evaluates Gratuity BASIC * 15 / 26", () => {
    const result = evaluateFormula("BASIC * 15 / 26", { BASIC: 300_000 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toBeCloseTo(173_076.92, 1);
  });

  it("returns error for unknown variable", () => {
    const result = evaluateFormula("UNKNOWN * 2", {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("formula_unknown_ref");
  });

  it("returns error for division by zero", () => {
    const result = evaluateFormula("100 / 0", {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("formula_div_zero");
  });

  it("returns error for empty formula", () => {
    const result = evaluateFormula("", {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("formula_empty");
  });

  it("returns error for syntax problem", () => {
    const result = evaluateFormula("100 ** 2", {});
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("formula_syntax");
  });
});

describe("formulaReferences", () => {
  it("keeps a braced name with a dash as one reference", () => {
    expect(formulaReferences("{PF-EE} * 2")).toEqual(["PF-EE"]);
  });

  it("skips CTC, GROSS and REF in any case", () => {
    expect(formulaReferences("ctc * 0.1 + gross + Ref")).toEqual([]);
  });
});

describe("checkFormula", () => {
  it("rejects a formula that ends early", () => {
    const result = checkFormula("BASIC *", ["BASIC"]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("formula_syntax");
  });

  it("rejects a name that is not a component", () => {
    const result = checkFormula("LUNCH + 1", ["BASIC"]);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("formula_unknown_ref");
    expect(result.message).toContain("LUNCH");
  });

  it("accepts known codes and names", () => {
    expect(checkFormula("min(BASIC*0.12, 21600)", ["Basic Salary", "BASIC"]).ok).toBe(true);
    expect(checkFormula("basic_salary * 0.4 + CTC * 0", ["Basic Salary"]).ok).toBe(true);
  });
});
