import { describe, expect, it } from "vitest";
import { jobRoleParentKey } from "../../lib/names.js";
import { JOB_ROLE_MESSAGES, validateJobRole } from "./job-role.validation.js";

describe("validateJobRole", () => {
  it("trims the role name", () => {
    const result = validateJobRole({
      name: "  Frontend Developer  ",
      departmentId: "dept-1",
    });
    expect(result.fields).toEqual({});
    expect(result.values?.name).toBe("Frontend Developer");
    expect(result.values?.nameKey).toBe("frontend developer");
  });

  it("rejects a blank name", () => {
    expect(validateJobRole({ name: "   ", departmentId: "dept-1" }).fields.name).toBe(
      JOB_ROLE_MESSAGES.nameRequired,
    );
  });
});

describe("jobRoleParentKey", () => {
  it("uses the position when present and the department otherwise", () => {
    expect(jobRoleParentKey("dept-1", "pos-1")).toBe("position:pos-1");
    expect(jobRoleParentKey("dept-1", null)).toBe("department:dept-1");
  });
});
