import { describe, expect, it } from "vitest";
import { hasAvailableLeaveType, resolveAllowanceOverrides } from "./leave-allowance.js";

describe("leave allowance precedence", () => {
  it("uses the job title over the employee type, including zero days", () => {
    const values = resolveAllowanceOverrides([
      { leaveTypeId: "annual", scopeKind: "job-title", days: 0 },
      { leaveTypeId: "annual", scopeKind: "employee-type", days: 12 },
      { leaveTypeId: "sick", scopeKind: "employee-type", days: 4 },
    ]);
    expect(values.get("annual")).toBe(0);
    expect(values.get("sick")).toBe(4);
    expect(values.has("other")).toBe(false);
  });
});

describe("available leave types", () => {
  it("shows only explicitly assigned types and earned comp off", () => {
    const allowances = new Map([
      ["sick", 5],
      ["unpaid", 60],
    ]);
    const earnedCompOffIds = new Set(["comp-off"]);
    expect(hasAvailableLeaveType("sick", false, allowances, earnedCompOffIds)).toBe(true);
    expect(hasAvailableLeaveType("unpaid", false, allowances, earnedCompOffIds)).toBe(true);
    expect(hasAvailableLeaveType("annual", false, allowances, earnedCompOffIds)).toBe(false);
    expect(hasAvailableLeaveType("comp-off", true, allowances, earnedCompOffIds)).toBe(true);
    expect(hasAvailableLeaveType("unused-comp-off", true, allowances, earnedCompOffIds)).toBe(
      false,
    );
  });
});
