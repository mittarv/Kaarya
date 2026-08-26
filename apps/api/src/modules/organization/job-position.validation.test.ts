import { describe, expect, it } from "vitest";
import { JOB_POSITION_MESSAGES, validateJobPosition } from "./job-position.validation.js";

describe("validateJobPosition", () => {
  const valid = {
    name: "  Software Engineer  ",
    departmentId: "department-1",
  };

  it("trims the position name", () => {
    const result = validateJobPosition(valid);
    expect(result.fields).toEqual({});
    expect(result.values?.name).toBe("Software Engineer");
    expect(result.values?.nameKey).toBe("software engineer");
    expect(result.values?.departmentId).toBe("department-1");
  });

  it("rejects a blank name", () => {
    expect(validateJobPosition({ ...valid, name: "  " }).fields.name).toBe(
      JOB_POSITION_MESSAGES.nameRequired,
    );
  });

  it("requires a department on create", () => {
    expect(validateJobPosition({ ...valid, departmentId: "" }).fields.departmentId).toBe(
      JOB_POSITION_MESSAGES.departmentInvalid,
    );
  });

  it("allows omitting department when editing a name only", () => {
    const result = validateJobPosition(
      { name: "Senior Software Engineer" },
      { requireDepartment: false },
    );
    expect(result.fields).toEqual({});
    expect(result.values?.departmentId).toBeNull();
  });
});
