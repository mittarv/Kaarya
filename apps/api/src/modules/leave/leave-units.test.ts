import { describe, expect, it } from "vitest";
import { describeLeaveDays, splitLeaveAroundDay, type LeaveDateRange } from "./leave-units.js";

/** Monday 16 to Friday 20 November 2026, unless told otherwise. */
const split = (
  date: string,
  dayCount: string,
  range: Partial<LeaveDateRange> = {},
  holidays: string[] = [],
) => {
  const leave = { startDate: "2026-11-16", endDate: "2026-11-18", ...range };
  const days = describeLeaveDays(leave, {
    holidays: new Map(holidays.map((day) => [day, "Holiday"])),
    workingDays: [1, 2, 3, 4, 5],
  });
  return splitLeaveAroundDay({ ...leave, dayCount }, days, date);
};

const kept = (result: ReturnType<typeof split>) =>
  result?.kept.map((part) => [part.startDate, part.endDate, part.dayCount]);

describe("splitLeaveAroundDay", () => {
  it("keeps the days on both sides of a middle date", () => {
    const result = split("2026-11-17", "3.00");
    expect(result?.cancelled).toMatchObject({ startDate: "2026-11-17", dayCount: "1.00" });
    expect(kept(result)).toEqual([
      ["2026-11-16", "2026-11-16", "1.00"],
      ["2026-11-18", "2026-11-18", "1.00"],
    ]);
  });

  it("keeps one part when the first or last date is cancelled", () => {
    expect(kept(split("2026-11-16", "3.00"))).toEqual([["2026-11-17", "2026-11-18", "2.00"]]);
    expect(kept(split("2026-11-18", "3.00"))).toEqual([["2026-11-16", "2026-11-17", "2.00"]]);
  });

  it("gives back half a day for a half-day end and leaves the other half day alone", () => {
    const range = { startHalfDay: "pm", endHalfDay: "am" } as const;
    const first = split("2026-11-16", "2.00", range);
    expect(first?.cancelled).toMatchObject({ dayCount: "0.50", startHalfDay: "pm" });
    expect(first?.kept).toEqual([
      {
        startDate: "2026-11-17",
        endDate: "2026-11-18",
        startHalfDay: null,
        endHalfDay: "am",
        dayCount: "1.50",
      },
    ]);
    expect(split("2026-11-17", "2.00", range)?.kept).toMatchObject([
      { startHalfDay: "pm", endHalfDay: null, dayCount: "0.50" },
      { startHalfDay: null, endHalfDay: "am", dayCount: "0.50" },
    ]);
  });

  it("refuses a weekly off or holiday, where no leave was taken", () => {
    const range = { startDate: "2026-11-20", endDate: "2026-11-23" };
    expect(split("2026-11-21", "2.00", range)).toBeNull();
    expect(split("2026-11-17", "2.00", {}, ["2026-11-17"])).toBeNull();
  });

  it("keeps nothing when the date was the only day of leave", () => {
    expect(kept(split("2026-11-16", "1.00", { endDate: "2026-11-16" }))).toEqual([]);
    const weekend = { startDate: "2026-11-20", endDate: "2026-11-22" };
    expect(kept(split("2026-11-20", "1.00", weekend))).toEqual([]);
  });

  it("does not change what the other days were charged when a holiday was added later", () => {
    const result = split("2026-11-17", "3.00", {}, ["2026-11-18"]);
    expect(kept(result)).toEqual([["2026-11-16", "2026-11-16", "2.00"]]);
  });
});
