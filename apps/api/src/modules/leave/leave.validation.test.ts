import { describe, expect, it } from "vitest";
import { computeDayCount, describeLeaveDays, rangesOverlap } from "./leave-units.js";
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

describe("describeLeaveDays", () => {
  const workingDays = [1, 2, 3, 4, 5];

  it("marks holidays and week offs with zero units", () => {
    const days = describeLeaveDays(
      { startDate: "2026-10-01", endDate: "2026-10-04" },
      { holidays: new Map([["2026-10-02", "Gandhi Jayanti"]]), workingDays },
    );
    expect(days.map((d) => [d.date, d.kind, d.units, d.holidayName])).toEqual([
      ["2026-10-01", "leave", "1.00", null],
      ["2026-10-02", "holiday", "0.00", "Gandhi Jayanti"],
      ["2026-10-03", "week_off", "0.00", null],
      ["2026-10-04", "week_off", "0.00", null],
    ]);
  });

  it("applies half days to the matching ends", () => {
    const days = describeLeaveDays(
      { startDate: "2026-09-01", endDate: "2026-09-03", startHalfDay: "pm", endHalfDay: "am" },
      { workingDays },
    );
    expect(days.map((d) => [d.units, d.half])).toEqual([
      ["0.50", "pm"],
      ["1.00", null],
      ["0.50", "am"],
    ]);
  });

  it("agrees with computeDayCount", () => {
    const input = {
      startDate: "2026-09-04",
      endDate: "2026-09-08",
      startHalfDay: "pm" as const,
    };
    const holidays = new Map([["2026-09-07", "Local holiday"]]);
    const total = describeLeaveDays(input, { holidays, workingDays }).reduce(
      (sum, d) => sum + Number(d.units),
      0,
    );
    expect(total.toFixed(2)).toBe(
      computeDayCount(input, { excludeDates: new Set(holidays.keys()), workingDays }),
    );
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
