import { describe, expect, it } from "vitest";
import { normalizeNameKey } from "../../lib/names.js";
import { DEPARTMENT_MESSAGES, validateDepartment } from "./department.validation.js";

describe("validateDepartment", () => {
  const valid = {
    name: "  Finance  ",
    headEmployeeId: "membership-1",
    companyId: "company-1",
  };

  it("trims the department name and accepts a head", () => {
    const result = validateDepartment(valid);
    expect(result.fields).toEqual({});
    expect(result.values?.name).toBe("Finance");
    expect(result.values?.nameKey).toBe("finance");
    expect(result.values?.headEmployeeId).toBe("membership-1");
    expect(result.values?.companyId).toBe("company-1");
  });

  it("rejects a blank or whitespace name", () => {
    expect(validateDepartment({ ...valid, name: "" }).fields.name).toBe(
      DEPARTMENT_MESSAGES.nameRequired,
    );
    expect(validateDepartment({ ...valid, name: "   " }).fields.name).toBe(
      DEPARTMENT_MESSAGES.nameRequired,
    );
  });

  it("requires a head / manager", () => {
    expect(validateDepartment({ ...valid, headEmployeeId: "" }).fields.headEmployeeId).toBe(
      DEPARTMENT_MESSAGES.headRequired,
    );
    expect(validateDepartment({ ...valid, headEmployeeId: "   " }).fields.headEmployeeId).toBe(
      DEPARTMENT_MESSAGES.headRequired,
    );
  });

  it("accepts headMembershipId as an alias", () => {
    const result = validateDepartment({
      name: "HR",
      headMembershipId: "membership-2",
    });
    expect(result.fields).toEqual({});
    expect(result.values?.headEmployeeId).toBe("membership-2");
    expect(result.values?.companyId).toBeNull();
  });

  it("treats names that differ only by case as the same key", () => {
    expect(normalizeNameKey("Finance")).toBe(normalizeNameKey(" finance "));
    expect(normalizeNameKey("FINANCE")).toBe("finance");
  });
});
