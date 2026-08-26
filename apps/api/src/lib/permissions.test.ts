import { describe, expect, it } from "vitest";
import { assignableRoleSlugs } from "./permissions.js";

describe("assignableRoleSlugs", () => {
  it("lets roles.manage assign Super Admin as a protected action", () => {
    expect(assignableRoleSlugs(["roles.manage"])).toEqual([
      "org_admin",
      "hr",
      "finance",
      "manager",
      "employee",
    ]);
  });

  it("lets people.invite assign only Employee", () => {
    expect(assignableRoleSlugs(["people.invite"])).toEqual(["employee"]);
  });

  it("returns no roles when the caller cannot invite", () => {
    expect(assignableRoleSlugs(["people.read"])).toEqual([]);
  });
});
