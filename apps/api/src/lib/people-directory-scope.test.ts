import { describe, expect, it } from "vitest";
import { revealReasonMissing } from "./field-sensitivity.js";
import { entityScopeWhere, isSameEntity } from "./people-directory-scope.js";

describe("ENTITY directory scope", () => {
  it("returns empty filter when viewer has no company", () => {
    expect(entityScopeWhere(null)).toEqual({ id: { in: [] } });
  });

  it("filters by department.companyId so Company A cannot see Company B", () => {
    const companyA = entityScopeWhere("company-a");
    const companyB = entityScopeWhere("company-b");
    expect(companyA).toEqual({ department: { companyId: "company-a" } });
    expect(companyB).toEqual({ department: { companyId: "company-b" } });
    expect(companyA).not.toEqual(companyB);
  });

  it("matches only same company", () => {
    expect(isSameEntity("a", "a")).toBe(true);
    expect(isSameEntity("a", "b")).toBe(false);
    expect(isSameEntity(null, "a")).toBe(false);
    expect(isSameEntity("a", null)).toBe(false);
  });
});

describe("revealReasonMissing", () => {
  it("requires a non-empty reason when policy asks for one", () => {
    expect(revealReasonMissing(true, undefined)).toBe(true);
    expect(revealReasonMissing(true, "  ")).toBe(true);
    expect(revealReasonMissing(true, "Payroll review")).toBe(false);
  });

  it("allows empty reason when policy does not require one", () => {
    expect(revealReasonMissing(false, undefined)).toBe(false);
    expect(revealReasonMissing(false, "")).toBe(false);
  });
});
