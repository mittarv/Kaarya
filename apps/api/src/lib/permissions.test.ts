import { describe, expect, it } from "vitest";
import {
  assignableRoleSlugs,
  HR_ADMIN_EXCLUDED_PERMISSIONS,
  isHrAdminTitle,
  ROLE_TEMPLATES,
} from "./permissions.js";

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

describe("HR Admin template", () => {
  const hr = ROLE_TEMPLATES.find((role) => role.slug === "hr");

  it("is named HR Admin and scoped to the organization", () => {
    expect(hr?.name).toBe("HR Admin");
    expect(hr?.permissions.length).toBeGreaterThan(0);
    for (const permission of hr?.permissions ?? []) {
      expect(hr?.scopes?.[permission]).toBe("ORGANIZATION");
    }
  });

  it("does not include audit, settings, or other admin-only grants", () => {
    for (const permission of HR_ADMIN_EXCLUDED_PERMISSIONS) {
      expect(hr?.permissions).not.toContain(permission);
    }
  });

  it("lets Entity Admin and HR Admin move people, and nobody else by default", () => {
    const holders = ROLE_TEMPLATES.filter((role) => role.permissions.includes("people.move"));
    expect(holders.map((role) => role.slug)).toEqual(["org_admin", "hr"]);
  });

  it("lets only Entity Admin change an employee's type by default", () => {
    const holders = ROLE_TEMPLATES.filter((role) =>
      role.permissions.includes("people.change_type"),
    );
    expect(holders.map((role) => role.slug)).toEqual(["org_admin"]);
  });

  it("lets HR verify profile documents and leaves that off Finance", () => {
    expect(hr?.permissions).toContain("documents.verify");
    const finance = ROLE_TEMPLATES.find((role) => role.slug === "finance");
    expect(finance?.permissions).toContain("people.edit");
    expect(finance?.permissions).not.toContain("documents.verify");
  });

  it("treats HR Admin titles as HR Admin and leaves other titles alone", () => {
    expect(isHrAdminTitle("HR Admin")).toBe(true);
    expect(isHrAdminTitle("hr admin")).toBe(true);
    expect(isHrAdminTitle("Senior HR Admin")).toBe(true);
    expect(isHrAdminTitle("Finance")).toBe(false);
    expect(isHrAdminTitle(null)).toBe(false);
  });
});
