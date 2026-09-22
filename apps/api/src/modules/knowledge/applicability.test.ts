import { describe, expect, it } from "vitest";
import { applicableMembershipFilter, audienceApplies } from "./applicability.js";

const subject = (over: Partial<Parameters<typeof audienceApplies>[1]> = {}) => ({
  departmentId: "dept-1",
  designationId: "desig-1",
  workLocation: "HQ",
  ...over,
});

describe("audienceApplies", () => {
  it("applies to everyone when there are no targets", () => {
    expect(audienceApplies([], subject())).toBe(true);
  });

  it("applies org-wide regardless of subject attributes", () => {
    expect(audienceApplies([{ targetType: "organization", targetValue: "*" }], subject())).toBe(
      true,
    );
  });

  it("matches on department", () => {
    const targets = [{ targetType: "department", targetValue: "dept-1" }];
    expect(audienceApplies(targets, subject())).toBe(true);
    expect(audienceApplies(targets, subject({ departmentId: "dept-2" }))).toBe(false);
  });

  it("matches on designation", () => {
    const targets = [{ targetType: "designation", targetValue: "desig-1" }];
    expect(audienceApplies(targets, subject())).toBe(true);
    expect(audienceApplies(targets, subject({ designationId: "desig-9" }))).toBe(false);
  });

  it("matches on work location", () => {
    const targets = [{ targetType: "location", targetValue: "HQ" }];
    expect(audienceApplies(targets, subject())).toBe(true);
    expect(audienceApplies(targets, subject({ workLocation: "Remote" }))).toBe(false);
  });

  it("does not match a null attribute even if a target value is present", () => {
    const targets = [{ targetType: "department", targetValue: "dept-1" }];
    expect(audienceApplies(targets, subject({ departmentId: null }))).toBe(false);
  });

  it("matches if any target row matches (union)", () => {
    const targets = [
      { targetType: "department", targetValue: "dept-x" },
      { targetType: "location", targetValue: "HQ" },
    ];
    expect(audienceApplies(targets, subject())).toBe(true);
  });
});

describe("applicableMembershipFilter", () => {
  it("returns only the employed base filter for no targets", () => {
    expect(applicableMembershipFilter("org-1", [])).toEqual({
      organizationId: "org-1",
      isEmployed: true,
      employmentStatus: { not: "exited" },
    });
  });

  it("ignores narrower rows when an organization-wide row exists", () => {
    const filter = applicableMembershipFilter("org-1", [
      { targetType: "organization", targetValue: "*" },
      { targetType: "department", targetValue: "dept-1" },
    ]);
    expect(filter.OR).toBeUndefined();
  });

  it("builds an OR union across departments, designations, and locations", () => {
    const filter = applicableMembershipFilter("org-1", [
      { targetType: "department", targetValue: "dept-1" },
      { targetType: "designation", targetValue: "desig-1" },
      { targetType: "location", targetValue: "HQ" },
    ]);
    expect(filter.OR).toEqual([
      { departmentId: { in: ["dept-1"] } },
      { designationId: { in: ["desig-1"] } },
      { workLocation: { in: ["HQ"] } },
    ]);
  });

  it("matches nobody when only unknown target types are present", () => {
    const filter = applicableMembershipFilter("org-1", [
      { targetType: "mystery", targetValue: "x" },
    ]);
    expect(filter.OR).toEqual([{ id: { in: [] } }]);
  });
});
