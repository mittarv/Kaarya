import { describe, expect, it } from "vitest";
import { revealReasonMissing } from "./field-sensitivity.js";
import {
  chooseDirectoryPermissionScope,
  directoryScopeFilter,
  memberInDirectoryScope,
} from "./people-directory-scope.js";

describe("directory scope after department/company decoupling", () => {
  it("treats ENTITY like ORGANIZATION (no company filter)", async () => {
    expect(
      await directoryScopeFilter("org-1", "ENTITY", {
        membershipId: "m1",
        departmentId: "d1",
        userId: "u1",
      }),
    ).toBeNull();
    expect(
      await memberInDirectoryScope(
        "org-1",
        "ENTITY",
        { membershipId: "m1", departmentId: "d1", userId: "u1" },
        {
          membershipId: "m2",
          userId: "u2",
          departmentId: "d2",
          reportsToMembershipId: null,
        },
      ),
    ).toBe(true);
  });

  it("keeps DEPARTMENT scoped to the viewer department", async () => {
    expect(
      await directoryScopeFilter("org-1", "DEPARTMENT", {
        membershipId: "m1",
        departmentId: "d1",
        userId: "u1",
      }),
    ).toEqual({ departmentId: "d1" });
  });
});

describe("chooseDirectoryPermissionScope", () => {
  it("keeps org admin and HR Admin organization-wide", () => {
    expect(
      chooseDirectoryPermissionScope({
        roleSlug: "org_admin",
        designationName: "Engineer",
        designationScope: "SELF",
        roleScope: "TEAM",
        fallback: "SELF",
      }),
    ).toBe("ORGANIZATION");
    expect(
      chooseDirectoryPermissionScope({
        roleSlug: "hr",
        designationName: "Engineer",
        designationScope: "TEAM",
        roleScope: "DEPARTMENT",
        fallback: "SELF",
      }),
    ).toBe("ORGANIZATION");
    expect(
      chooseDirectoryPermissionScope({
        roleSlug: "member",
        designationName: "HR Admin",
        designationScope: "TEAM",
        roleScope: "DEPARTMENT",
        fallback: "SELF",
      }),
    ).toBe("ORGANIZATION");
    expect(
      chooseDirectoryPermissionScope({
        roleSlug: "hr",
        designationName: null,
        designationScope: null,
        roleScope: null,
        fallback: "SELF",
      }),
    ).toBe("ORGANIZATION");
  });

  it("uses the wider of the finance role scope and the job-title scope", () => {
    expect(
      chooseDirectoryPermissionScope({
        roleSlug: "finance",
        designationName: "Accountant",
        designationScope: "TEAM",
        roleScope: "ORGANIZATION",
        fallback: "SELF",
      }),
    ).toBe("ORGANIZATION");
    expect(
      chooseDirectoryPermissionScope({
        roleSlug: "finance",
        designationName: "Accountant",
        designationScope: "DEPARTMENT",
        roleScope: "TEAM",
        fallback: "SELF",
      }),
    ).toBe("DEPARTMENT");
  });

  it("falls back when neither the title nor the role grants a scope", () => {
    expect(
      chooseDirectoryPermissionScope({
        roleSlug: "member",
        designationName: null,
        designationScope: null,
        roleScope: null,
        fallback: "SELF",
      }),
    ).toBe("SELF");
  });
});

describe("revealReasonMissing", () => {
  it("requires a non-empty reason when policy asks for one", () => {
    expect(revealReasonMissing(true, undefined)).toBe(true);
    expect(revealReasonMissing(true, "  ")).toBe(true);
    expect(revealReasonMissing(true, "Payroll review")).toBe(false);
  });

  it("allows empty reason when policy does not require one", () => {
    expect(revealReasonMissing(false, undefined)).toBe(false);
    expect(revealReasonMissing(false, "")).toBe(false);
  });
});
