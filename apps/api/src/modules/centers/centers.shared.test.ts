import { describe, expect, it } from "vitest";
import {
  assignmentActiveOn,
  normalizeCodeKey,
  planCloseOpenAssignment,
  subtractOneDay,
  toDateOnly,
} from "./centers.shared.js";

describe("centers.shared", () => {
  it("normalizes codes like names (case/space insensitive)", () => {
    expect(normalizeCodeKey("  CC-Client-A ")).toBe("cc-client-a");
  });

  it("subtracts one calendar day for closing assignments", () => {
    expect(subtractOneDay("2026-09-23")).toBe("2026-09-22");
    expect(subtractOneDay("2026-03-01")).toBe("2026-02-28");
  });

  it("treats open-ended assignments as active on as-of date", () => {
    const from = toDateOnly("2026-01-01");
    const asOf = toDateOnly("2026-06-15");
    expect(assignmentActiveOn(asOf, from, null)).toBe(true);
    expect(assignmentActiveOn(asOf, from, toDateOnly("2026-06-14"))).toBe(false);
    expect(assignmentActiveOn(asOf, from, toDateOnly("2026-06-15"))).toBe(true);
    expect(assignmentActiveOn(asOf, toDateOnly("2026-07-01"), null)).toBe(false);
  });

  it("replaces same-day open assignments instead of writing invalid effectiveTo", () => {
    const openFrom = toDateOnly("2026-09-23");
    expect(planCloseOpenAssignment(openFrom, "2026-09-23")).toEqual({ action: "replace" });
    expect(planCloseOpenAssignment(openFrom, "2026-09-24")).toEqual({
      action: "close",
      effectiveTo: toDateOnly("2026-09-23"),
    });
    expect(planCloseOpenAssignment(openFrom, "2026-09-22")).toEqual({
      action: "reject",
      message: "Effective from cannot be before the current assignment start date.",
    });
  });
});
