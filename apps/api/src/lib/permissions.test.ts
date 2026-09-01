import { describe, expect, it } from "vitest";
import { assignableRoleSlugs } from "./permissions.js";

describe("assignableRoleSlugs", () => {
  it("lets roles.manage assign org admin only", () => {
    expect(assignableRoleSlugs(["roles.manage"])).toEqual(["org_admin"]);
  });

  it("does not expose invite-time role pickers", () => {
    expect(assignableRoleSlugs(["people.invite"])).toEqual([]);
  });

  it("returns empty for read-only people access", () => {
    expect(assignableRoleSlugs(["people.read"])).toEqual([]);
  });
});
