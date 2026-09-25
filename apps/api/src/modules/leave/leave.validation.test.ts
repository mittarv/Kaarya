import { describe, expect, it } from "vitest";
import { computeDayCount, rangesOverlap } from "./leave-units.js";
import { parseCreateLeaveRequest, parseRejectDecision } from "./leave.validation.js";

describe("computeDayCount", () => {
  it("counts full multi-day ranges inclusively", () => {
    expect(computeDayCount({ startDate: "2026-09-01", endDate: "2026-09-03" })).toBe("3.00");
  });

  it("treats a single full day as 1.00", () => {
    expect(computeDayCount({ startDate: "2026-09-01", endDate: "2026-09-01" })).toBe("1.00");
  });

  it("treats a single half day as 0.50", () => {
    expect(
      computeDayCount({ startDate: "2026-09-01", endDate: "2026-09-01", startHalfDay: "am" }),
    ).toBe("0.50");
    expect(
      computeDayCount({ startDate: "2026-09-01", endDate: "2026-09-01", endHalfDay: "pm" }),
    ).toBe("0.50");
  });

  it("treats am+pm on the same day as a full day", () => {
    expect(
      computeDayCount({
        startDate: "2026-09-01",
        endDate: "2026-09-01",
        startHalfDay: "am",
        endHalfDay: "pm",
      }),
    ).toBe("1.00");
  });

  it("subtracts half days from multi-day range ends", () => {
    expect(
      computeDayCount({
        startDate: "2026-09-01",
        endDate: "2026-09-03",
        startHalfDay: "pm",
        endHalfDay: "am",
      }),
    ).toBe("2.00");
  });

  it("excludes holidays and non-working weekdays", () => {
    // 2026-09-01 Tue … 2026-09-04 Fri; exclude Wed holiday and weekends via Mon–Fri
    expect(
      computeDayCount(
        { startDate: "2026-09-01", endDate: "2026-09-06" },
        {
          excludeDates: new Set(["2026-09-02"]),
          workingDays: [1, 2, 3, 4, 5],
        },
      ),
    ).toBe("3.00"); // Tue, Thu, Fri (Wed holiday; Sat/Sun off)
  });
});

describe("rangesOverlap half-day AM/PM", () => {
  it("allows AM and PM on the same day", () => {
    expect(
      rangesOverlap(
        { startDate: "2026-09-10", endDate: "2026-09-10", startHalfDay: "am" },
        { startDate: "2026-09-10", endDate: "2026-09-10", startHalfDay: "pm" },
      ),
    ).toBe(false);
  });

  it("rejects two AM halves on the same day", () => {
    expect(
      rangesOverlap(
        { startDate: "2026-09-10", endDate: "2026-09-10", startHalfDay: "am" },
        { startDate: "2026-09-10", endDate: "2026-09-10", endHalfDay: "am" },
      ),
    ).toBe(true);
  });

  it("rejects full day against any half day", () => {
    expect(
      rangesOverlap(
        { startDate: "2026-09-10", endDate: "2026-09-10" },
        { startDate: "2026-09-10", endDate: "2026-09-10", startHalfDay: "pm" },
      ),
    ).toBe(true);
  });

  it("detects multi-day overlap", () => {
    expect(
      rangesOverlap(
        { startDate: "2026-09-01", endDate: "2026-09-05" },
        { startDate: "2026-09-05", endDate: "2026-09-07" },
      ),
    ).toBe(true);
  });

  it("allows adjacent non-overlapping full days", () => {
    expect(
      rangesOverlap(
        { startDate: "2026-09-01", endDate: "2026-09-02" },
        { startDate: "2026-09-03", endDate: "2026-09-04" },
      ),
    ).toBe(false);
  });
});

describe("parseCreateLeaveRequest", () => {
  it("computes dayCount for a valid request", () => {
    const result = parseCreateLeaveRequest({
      leaveTypeId: "lt-1",
      startDate: "2026-09-01",
      endDate: "2026-09-01",
      startHalfDay: "am",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.values.dayCount).toBe("0.50");
    }
  });

  it("rejects end before start", () => {
    const result = parseCreateLeaveRequest({
      leaveTypeId: "lt-1",
      startDate: "2026-09-05",
      endDate: "2026-09-01",
    });
    expect(result.ok).toBe(false);
  });
});

describe("parseRejectDecision", () => {
  it("requires a non-empty decision note", () => {
    expect(parseRejectDecision({}).ok).toBe(false);
    expect(parseRejectDecision({ decisionNote: "   " }).ok).toBe(false);
  });

  it("accepts a trimmed reason", () => {
    const result = parseRejectDecision({ decisionNote: "  Team coverage  " });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.values.decisionNote).toBe("Team coverage");
    }
  });
});
