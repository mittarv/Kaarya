import { describe, expect, it } from "vitest";
import { deletedJobRoleParentKey, jobRoleParentKey } from "../../lib/names.js";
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

  it("rejects names exceeding 191 characters", () => {
    const tooLong = "x".repeat(192);
    expect(validateJobRole({ name: tooLong, departmentId: "dept-1" }).fields.name).toBe(
      JOB_ROLE_MESSAGES.nameInvalid,
    );
  });

  it("exposes the deactivateDependency message", () => {
    expect(JOB_ROLE_MESSAGES.deactivateDependency).toBe(
      "Reassign the employees holding this job title before marking it inactive.",
    );
  });
});

describe("jobRoleParentKey", () => {
  it("scopes a live title to its department", () => {
    expect(jobRoleParentKey("dept-1")).toBe("department:dept-1");
  });

  it("moves a soft-deleted title out of the department scope so the name frees up", () => {
    expect(deletedJobRoleParentKey("role-1")).toBe("deleted:role-1");
    expect(deletedJobRoleParentKey("role-1")).not.toBe(jobRoleParentKey("dept-1"));
  });
});
