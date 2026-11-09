import { describe, expect, it } from "vitest";
import { ACCESS_MESSAGES, validateAccessConfig } from "./access.validation.js";

describe("validateAccessConfig", () => {
  const manager = {
    modules: ["my_space", "operations"],
    features: ["my_space_home", "leave_management"],
    permissions: ["space.view", "leave.view", "leave.approve"],
  };

  it("accepts a valid module, feature, and permission tree", () => {
    const result = validateAccessConfig(manager);
    expect(result.fields).toEqual({});
    expect(result.values?.modules).toEqual(["my_space", "operations"]);
    expect(result.values?.features).toEqual([
      "my_space_home",
      "my_profile",
      "my_compensation",
      "my_reimbursement",
      "my_payslips",
      "my_attendance",
      "my_rewards",
      "my_leave",
      "voluntary_exit",
      "leave_management",
    ]);
    expect(result.values?.permissions).toEqual([
      "space.view",
      "exit.create_voluntary",
      "profile.edit",
      "profile.documents_manage",
      "compensation.self.view",
      "reimbursement.self.view",
      "reimbursement.self.submit",
      "payslip.self.view",
      "form16.self.view",
      "rewards.self.participate",
      "leave.view",
      "leave.approve",
    ]);
    expect(result.values?.grants.some((row) => row.permission === "leave.approve")).toBe(true);
  });

  it("always keeps My Space even when it is omitted", () => {
    const result = validateAccessConfig({
      modules: ["operations"],
      features: ["leave_management"],
      permissions: ["leave.view"],
    });
    expect(result.fields).toEqual({});
    expect(result.values?.modules).toContain("my_space");
    expect(result.values?.features).toContain("my_space_home");
    expect(result.values?.features).toContain("my_profile");
    expect(result.values?.permissions).toContain("space.view");
    expect(result.values?.permissions).toContain("profile.edit");
  });

  it("rejects unknown module, feature, and permission ids", () => {
    expect(validateAccessConfig({ ...manager, modules: ["nope"] }).fields.modules).toBe(
      ACCESS_MESSAGES.moduleInvalid,
    );
    expect(validateAccessConfig({ ...manager, features: ["nope"] }).fields.features).toBe(
      ACCESS_MESSAGES.featureInvalid,
    );
    expect(
      validateAccessConfig({ ...manager, permissions: ["nope.view"] }).fields.permissions,
    ).toBe(ACCESS_MESSAGES.permissionInvalid);
  });

  it("rejects a feature whose module was not selected", () => {
    const result = validateAccessConfig({
      modules: ["my_space"],
      features: ["leave_management"],
      permissions: ["leave.view"],
    });
    expect(result.fields.features).toBe(ACCESS_MESSAGES.featureModule);
  });

  it("rejects a permission whose feature was not selected", () => {
    const result = validateAccessConfig({
      modules: ["my_space", "operations"],
      features: ["my_space_home"],
      permissions: ["leave.approve"],
    });
    expect(result.fields.permissions).toBe(ACCESS_MESSAGES.permissionFeature);
  });

  it("rejects a module with no features and a feature with no permissions", () => {
    expect(
      validateAccessConfig({
        modules: ["my_space", "operations"],
        features: ["my_space_home"],
        permissions: ["space.view"],
      }).fields.features,
    ).toBe(ACCESS_MESSAGES.moduleFeatureRequired);
    expect(
      validateAccessConfig({
        modules: ["my_space", "operations"],
        features: ["leave_management"],
        permissions: ["space.view"],
      }).fields.permissions,
    ).toBe(ACCESS_MESSAGES.featurePermissionRequired);
  });

  it("deduplicates ids and accepts permission objects with scope", () => {
    const result = validateAccessConfig({
      modules: ["my_space", "operations", "operations"],
      features: ["leave_management", "leave_management"],
      permissions: [
        "leave.view",
        { id: "leave.approve", scope: "TEAM" },
        { permission: "leave.view", scope: "TEAM" },
      ],
    });
    expect(result.fields).toEqual({});
    expect(result.values?.modules).toEqual(["my_space", "operations"]);
    expect(result.values?.grants.find((row) => row.permission === "leave.approve")?.scope).toBe(
      "TEAM",
    );
  });

  it("keeps TEAM scope when grants are sent as objects", () => {
    const result = validateAccessConfig({
      ...manager,
      permissions: [
        { id: "leave.view", scope: "TEAM" },
        { id: "leave.approve", scope: "TEAM" },
      ],
    });
    expect(result.fields).toEqual({});
    expect(result.values?.grants.find((row) => row.permission === "leave.view")?.scope).toBe(
      "TEAM",
    );
    expect(result.values?.grants.find((row) => row.permission === "leave.approve")?.scope).toBe(
      "TEAM",
    );
  });

  it("rejects an invalid scope", () => {
    const result = validateAccessConfig({
      ...manager,
      permissions: [{ id: "leave.view", scope: "EVERYONE" }],
    });
    expect(result.fields.permissions).toBe(ACCESS_MESSAGES.scopeInvalid);
  });

  it("requires roles.manage when protecting Super Admin", () => {
    const result = validateAccessConfig(manager, { requireRolesManage: true });
    expect(result.fields.permissions).toBe(ACCESS_MESSAGES.orgAdminRoles);
    const withManage = validateAccessConfig(
      {
        modules: ["my_space", "administration"],
        features: ["my_space_home", "access_permissions"],
        permissions: ["roles.manage"],
      },
      { requireRolesManage: true },
    );
    expect(withManage.fields).toEqual({});
  });

  it("adds people.read when people.invite is granted without View", () => {
    const result = validateAccessConfig({
      modules: ["my_space", "people_structure"],
      features: ["my_space_home", "people_directory"],
      permissions: ["people.invite"],
    });
    expect(result.fields).toEqual({});
    expect(result.values?.permissions).toEqual(
      expect.arrayContaining(["people.invite", "people.read"]),
    );
  });
});
