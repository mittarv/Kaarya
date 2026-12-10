import { describe, expect, it } from "vitest";
import { normalizeNameKey } from "../../lib/names.js";
import { DEPARTMENT_MESSAGES, validateDepartment } from "./department.validation.js";

describe("validateDepartment", () => {
  const valid = {
    name: "  Finance  ",
    headEmployeeId: "membership-1",
    status: "active",
  };

  it("trims the department name and accepts a head", () => {
    const result = validateDepartment(valid);
    expect(result.fields).toEqual({});
    expect(result.values?.name).toBe("Finance");
    expect(result.values?.nameKey).toBe("finance");
    expect(result.values?.headEmployeeId).toBe("membership-1");
    expect(result.values?.status).toBe("active");
  });

  it("rejects a blank or whitespace name", () => {
    expect(validateDepartment({ ...valid, name: "" }).fields.name).toBe(
      DEPARTMENT_MESSAGES.nameRequired,
    );
    expect(validateDepartment({ ...valid, name: "   " }).fields.name).toBe(
      DEPARTMENT_MESSAGES.nameRequired,
    );
  });

  it("allows creating a department without a head", () => {
    const result = validateDepartment({ name: "Finance", headEmployeeId: "" });
    expect(result.fields).toEqual({});
    expect(result.values?.name).toBe("Finance");
    expect(result.values?.headEmployeeId).toBeNull();
    expect(result.values?.status).toBe("active");
  });

  it("accepts headMembershipId as an alias", () => {
    const result = validateDepartment({
      name: "HR",
      headMembershipId: "membership-2",
      status: "inactive",
    });
    expect(result.fields).toEqual({});
    expect(result.values?.headEmployeeId).toBe("membership-2");
    expect(result.values?.status).toBe("inactive");
  });

  it("rejects invalid status values", () => {
    expect(validateDepartment({ name: "Legal", status: "archived" }).fields.status).toBe(
      DEPARTMENT_MESSAGES.statusInvalid,
    );
  });

  it("does not require a company on create", () => {
    const result = validateDepartment({ name: "Ops" });
    expect(result.fields).toEqual({});
    expect(result.values?.name).toBe("Ops");
  });

  it("treats names that differ only by case as the same key", () => {
    expect(normalizeNameKey("Finance")).toBe(normalizeNameKey(" finance "));
    expect(normalizeNameKey("FINANCE")).toBe("finance");
  });

  it("handles description field: undefined when omitted, trimmed string, null when blank", () => {
    const omitted = validateDepartment({ name: "Finance" });
    expect(omitted.fields).toEqual({});
    expect(omitted.values?.description).toBeUndefined();

    const withDesc = validateDepartment({ name: "Finance", description: "  Handles money  " });
    expect(withDesc.fields).toEqual({});
    expect(withDesc.values?.description).toBe("Handles money");

    const blankDesc = validateDepartment({ name: "Finance", description: "   " });
    expect(blankDesc.fields).toEqual({});
    expect(blankDesc.values?.description).toBeNull();
  });

  it("rejects description exceeding 191 characters or non-string", () => {
    const tooLong = "a".repeat(192);
    const result = validateDepartment({ name: "Finance", description: tooLong });
    expect(result.fields.description).toBe(DEPARTMENT_MESSAGES.descriptionInvalid);
    expect(result.values).toBeNull();

    const nonString = validateDepartment({ name: "Finance", description: 12345 });
    expect(nonString.fields.description).toBe(DEPARTMENT_MESSAGES.descriptionInvalid);
    expect(nonString.values).toBeNull();
  });
});
