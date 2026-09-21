import { describe, expect, it } from "vitest";
import { revealReasonMissing } from "./field-sensitivity.js";
import { directoryScopeFilter, memberInDirectoryScope } from "./people-directory-scope.js";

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
