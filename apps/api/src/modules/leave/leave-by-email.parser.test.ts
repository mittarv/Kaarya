import { describe, expect, it } from "vitest";
import { parseLeaveEmailDates } from "./leave-by-email.parser.js";

describe("parseLeaveEmailDates", () => {
  const receivedAt = new Date("2026-11-26T19:00:00.000Z");

  it("uses the organization's timezone for today and tomorrow", () => {
    expect(
      parseLeaveEmailDates("I will be away today and tomorrow", receivedAt, "Asia/Kolkata"),
    ).toEqual({
      startDate: "2026-11-27",
      endDate: "2026-11-28",
      ranges: [{ startDate: "2026-11-27", endDate: "2026-11-28" }],
      usedTodayFallback: false,
    });
  });

  it("parses ISO and day-first numeric date ranges", () => {
    expect(parseLeaveEmailDates("Leave from 2026-12-02 to 2026-12-04", receivedAt, "UTC")).toEqual({
      startDate: "2026-12-02",
      endDate: "2026-12-04",
      ranges: [{ startDate: "2026-12-02", endDate: "2026-12-04" }],
      usedTodayFallback: false,
    });
    expect(parseLeaveEmailDates("Leave 03/12/2026 to 05/12/2026", receivedAt, "UTC")).toEqual({
      startDate: "2026-12-03",
      endDate: "2026-12-05",
      ranges: [{ startDate: "2026-12-03", endDate: "2026-12-05" }],
      usedTodayFallback: false,
    });
  });

  it("parses written month names and ignores invalid dates", () => {
    expect(
      parseLeaveEmailDates("Out from 5 Dec 2026 to December 7, 2026", receivedAt, "UTC"),
    ).toEqual({
      startDate: "2026-12-05",
      endDate: "2026-12-07",
      ranges: [{ startDate: "2026-12-05", endDate: "2026-12-07" }],
      usedTodayFallback: false,
    });
    expect(parseLeaveEmailDates("On 31 February 2026", receivedAt, "UTC")).toEqual({
      startDate: "2026-11-26",
      endDate: "2026-11-26",
      ranges: [{ startDate: "2026-11-26", endDate: "2026-11-26" }],
      usedTodayFallback: true,
    });
  });

  it("defaults to the received date when no date is mentioned", () => {
    expect(parseLeaveEmailDates("I am away", receivedAt, "UTC")).toEqual({
      startDate: "2026-11-26",
      endDate: "2026-11-26",
      ranges: [{ startDate: "2026-11-26", endDate: "2026-11-26" }],
      usedTodayFallback: true,
    });
  });

  it("keeps non-contiguous dates as separate requests", () => {
    expect(parseLeaveEmailDates("I am away 5 Dec 2026 and 7 Dec 2026", receivedAt, "UTC")).toEqual({
      startDate: "2026-12-05",
      endDate: "2026-12-07",
      ranges: [
        { startDate: "2026-12-05", endDate: "2026-12-05" },
        { startDate: "2026-12-07", endDate: "2026-12-07" },
      ],
      usedTodayFallback: false,
    });
  });
});
