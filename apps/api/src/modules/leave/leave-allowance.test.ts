import { describe, expect, it } from "vitest";
import { resolveAllowanceOverrides } from "./leave-allowance.js";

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
