import { describe, expect, it } from "vitest";
import {
  employedMembershipFilter,
  filterEmployeeFacingNavigation,
  isOperatorOnlyAdmin,
  nonEmployeeOperatorExclusion,
  resolveIsEmployed,
} from "./membership-employment.js";

describe("membership employment", () => {
  it("treats org admins without employment as operators", () => {
    expect(isOperatorOnlyAdmin({ roleSlug: "org_admin", isEmployed: false })).toBe(true);
    expect(isOperatorOnlyAdmin({ roleSlug: "org_admin", isEmployed: true })).toBe(false);
    expect(isOperatorOnlyAdmin({ roleSlug: "member", isEmployed: false })).toBe(false);
  });

  it("excludes operator-only admins from roster filters", () => {
    expect(nonEmployeeOperatorExclusion()).toEqual({
      NOT: { roleSlug: "org_admin", isEmployed: false },
    });
    expect(employedMembershipFilter()).toEqual({ isEmployed: true });
  });

  it("resolves employment consistently for provision and people edit", () => {
    expect(resolveIsEmployed({ roleSlug: "member" })).toBe(true);
    expect(resolveIsEmployed({ roleSlug: "org_admin", existingIsEmployed: false })).toBe(false);
    expect(
      resolveIsEmployed({
        roleSlug: "org_admin",
        existingIsEmployed: false,
        designationId: "role-1",
      }),
    ).toBe(true);
    expect(
      resolveIsEmployed({
        roleSlug: "org_admin",
        existingIsEmployed: false,
        designationId: "role-1",
        employmentType: "Full-time",
      }),
    ).toBe(true);
    expect(
      resolveIsEmployed({
        roleSlug: "org_admin",
        existingIsEmployed: false,
        employeeNumber: "E-12",
      }),
    ).toBe(true);
    expect(
      resolveIsEmployed({
        roleSlug: "org_admin",
        existingIsEmployed: false,
        joinedOn: "2026-01-01",
      }),
    ).toBe(true);
    expect(
      resolveIsEmployed({
        roleSlug: "org_admin",
        existingIsEmployed: false,
        employmentType: "Full-time",
      }),
    ).toBe(true);
    expect(
      resolveIsEmployed({
        roleSlug: "org_admin",
        existingIsEmployed: false,
        departmentId: "dept-1",
      }),
    ).toBe(true);
    expect(
      resolveIsEmployed({
        roleSlug: "org_admin",
        existingIsEmployed: true,
        designationId: "role-1",
        employmentStatus: "exited",
      }),
    ).toBe(false);
    expect(
      resolveIsEmployed({
        roleSlug: "org_admin",
        existingIsEmployed: true,
        designationId: null,
      }),
    ).toBe(true);
  });

  it("hides employee self-service nav until employed", () => {
    const navigation = [
      {
        id: "my_space",
        children: [
          { id: "my_profile", name: "Profile", to: "/app/profile" },
          { id: "voluntary_exit", name: "Exit", to: "/app/exit" },
        ],
      },
      {
        id: "administration",
        children: [{ id: "admin_overview", name: "Overview", to: "/app/overview" }],
      },
    ];
    const filtered = filterEmployeeFacingNavigation(navigation, false);
    expect(filtered[0]?.children).toEqual([]);
    expect(filtered[1]?.children).toHaveLength(1);
    expect(filterEmployeeFacingNavigation(navigation, true)).toEqual(navigation);
  });
});
