import { describe, expect, it } from "vitest";
import {
  catalogForEnabledModules,
  LOCKED_PERMISSION_IDS,
  permissionsOfDisabledModules,
} from "./access-catalog.js";
import { combineMemberPermissions } from "./job-role-access.js";
import { ROLE_TEMPLATES } from "./permissions.js";

const ADMIN_REWARD_PERMISSIONS = [
  "rewards.view",
  "rewards.manage",
  "rewards.announce",
  "rewards.leadership_pick",
];

const template = (slug: string) => ROLE_TEMPLATES.find((role) => role.slug === slug);

describe("rewards access", () => {
  it("gives every member the locked participate permission", () => {
    expect(LOCKED_PERMISSION_IDS).toContain("rewards.self.participate");
    const granted = combineMemberPermissions({
      roleSlug: "member",
      rolePermissions: [],
      designationName: "Engineer",
      designationPermissions: [],
    });
    expect(granted).toContain("rewards.self.participate");
    for (const permission of ADMIN_REWARD_PERMISSIONS) {
      expect(granted).not.toContain(permission);
    }
  });

  it("gives org admins every rewards permission", () => {
    for (const permission of ADMIN_REWARD_PERMISSIONS) {
      expect(template("org_admin")?.permissions).toContain(permission);
    }
  });

  it("gives HR view, manage, and announce but not the Leadership pick", () => {
    const hr = template("hr");
    expect(hr?.permissions).toEqual(
      expect.arrayContaining(["rewards.view", "rewards.manage", "rewards.announce"]),
    );
    expect(hr?.permissions).not.toContain("rewards.leadership_pick");

    const hrTitle = combineMemberPermissions({
      roleSlug: "member",
      rolePermissions: [],
      designationName: "HR Admin",
      designationPermissions: [],
    });
    expect(hrTitle).toEqual(
      expect.arrayContaining(["rewards.view", "rewards.manage", "rewards.announce"]),
    );
    expect(hrTitle).not.toContain("rewards.leadership_pick");
  });

  it("lets a job title grant the Leadership pick on its own", () => {
    const granted = combineMemberPermissions({
      roleSlug: "member",
      rolePermissions: [],
      designationName: "CEO",
      designationPermissions: ["rewards.leadership_pick"],
    });
    expect(granted).toContain("rewards.leadership_pick");
    expect(granted).not.toContain("rewards.manage");
  });

  it("only offers the admin feature when the rewards module is enabled", () => {
    const off = catalogForEnabledModules(["employees", "organization"]);
    expect(off.features.map((row) => row.id)).not.toContain("rewards_admin");
    expect(off.permissions.map((row) => row.id)).not.toContain("rewards.manage");

    const on = catalogForEnabledModules(["employees", "organization", "rewards"]);
    expect(on.features.map((row) => row.id)).toContain("rewards_admin");
    expect(on.modules.map((row) => row.id)).toContain("engagement");
    expect(on.permissions.map((row) => row.id)).toEqual(
      expect.arrayContaining(ADMIN_REWARD_PERMISSIONS),
    );
  });

  it("lists grants hidden by a turned-off module so saving a job title keeps them", () => {
    const hidden = permissionsOfDisabledModules(["employees", "organization"]);
    for (const permission of ADMIN_REWARD_PERMISSIONS) expect(hidden.has(permission)).toBe(true);
    expect(hidden.has("rewards.self.participate")).toBe(false);

    const none = permissionsOfDisabledModules(["employees", "organization", "rewards"]);
    expect(none.has("rewards.manage")).toBe(false);
  });
});
