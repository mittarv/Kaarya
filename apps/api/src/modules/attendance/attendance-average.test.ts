import { describe, expect, it } from "vitest";
import { averageWorkingHours, shiftWorkingMinutes } from "./attendance-average.js";

const at = (iso: string) => new Date(iso);
const day = (
  workDate: string,
  status: string,
  sessions: Array<[string, string | null]>,
  clocks: { checkIn?: string; checkOut?: string | null } = {},
) => ({
  workDate,
  status,
  checkIn: clocks.checkIn ? at(clocks.checkIn) : null,
  checkOut: clocks.checkOut ? at(clocks.checkOut) : null,
  segments: sessions.map(([checkIn, checkOut]) => ({
    checkIn: at(checkIn),
    checkOut: checkOut ? at(checkOut) : null,
  })),
});

describe("averageWorkingHours", () => {
  it("shows nothing on the first day while the employee is still checked in", () => {
    expect(
      averageWorkingHours(
        [day("2026-12-01", "present", [["2026-12-01T09:30:00Z", null]])],
        "2026-12-01",
      ),
    ).toEqual({ averageMinutes: null, totalMinutes: 0, daysCounted: 0 });
  });

  it("averages worked days only, four days into the month", () => {
    const result = averageWorkingHours(
      [
        day("2026-12-01", "present", [["2026-12-01T09:00:00Z", "2026-12-01T18:00:00Z"]]),
        day("2026-12-02", "late", [["2026-12-02T09:30:00Z", "2026-12-02T17:30:00Z"]]),
        day("2026-12-03", "on_leave", []),
        day("2026-12-04", "present", [["2026-12-04T09:00:00Z", null]]),
      ],
      "2026-12-04",
    );
    expect(result).toEqual({ averageMinutes: 510, totalMinutes: 1020, daysCounted: 2 });
  });

  it("adds sessions and leaves breaks out", () => {
    expect(
      averageWorkingHours(
        [
          day("2026-12-01", "present", [
            ["2026-12-01T09:00:00Z", "2026-12-01T13:00:00Z"],
            ["2026-12-01T14:00:00Z", "2026-12-01T18:30:00Z"],
          ]),
        ],
        "2026-12-02",
      ).averageMinutes,
    ).toBe(510);
  });

  it("skips a missed check-out, absence and future days", () => {
    expect(
      averageWorkingHours(
        [
          day("2026-12-01", "present", [["2026-12-01T09:00:00Z", null]]),
          day("2026-12-02", "absent", []),
          day("2026-12-09", "present", [["2026-12-09T09:00:00Z", "2026-12-09T18:00:00Z"]]),
        ],
        "2026-12-05",
      ).daysCounted,
    ).toBe(0);
  });

  it("counts half days and work on weekly offs or holidays", () => {
    const result = averageWorkingHours(
      [
        day("2026-12-01", "half_day", [["2026-12-01T09:00:00Z", "2026-12-01T13:30:00Z"]]),
        day("2026-12-06", "weekly_off", [["2026-12-06T10:00:00Z", "2026-12-06T14:00:00Z"]]),
        day("2026-12-25", "holiday", []),
      ],
      "2026-12-31",
    );
    expect(result).toEqual({ averageMinutes: 255, totalMinutes: 510, daysCounted: 2 });
  });

  it("uses day-level clocks when a record has no sessions", () => {
    expect(
      averageWorkingHours(
        [
          day("2026-12-01", "present", [], {
            checkIn: "2026-12-01T22:00:00Z",
            checkOut: "2026-12-02T06:00:00Z",
          }),
        ],
        "2026-12-02",
      ).averageMinutes,
    ).toBe(480);
  });
});

describe("shiftWorkingMinutes", () => {
  it("subtracts the break and wraps overnight shifts", () => {
    expect(shiftWorkingMinutes({ startTime: "09:00", endTime: "18:00", breakMinutes: 60 })).toBe(
      480,
    );
    expect(shiftWorkingMinutes({ startTime: "22:00", endTime: "06:00", breakMinutes: 0 })).toBe(
      480,
    );
    expect(shiftWorkingMinutes(null)).toBeNull();
  });
});
