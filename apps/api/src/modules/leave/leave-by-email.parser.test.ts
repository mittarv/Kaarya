import { describe, expect, it } from "vitest";
import {
  parseLeaveEmailDates,
  parseLeaveEmailSegments,
  resolveEmailLeaveType,
} from "./leave-by-email.parser.js";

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
      missingMonth: false,
    });
  });

  it("parses ISO and day-first numeric date ranges", () => {
    expect(parseLeaveEmailDates("Leave from 2026-12-02 to 2026-12-04", receivedAt, "UTC")).toEqual({
      startDate: "2026-12-02",
      endDate: "2026-12-04",
      ranges: [{ startDate: "2026-12-02", endDate: "2026-12-04" }],
      usedTodayFallback: false,
      missingMonth: false,
    });
    expect(parseLeaveEmailDates("Leave 03/12/2026 to 05/12/2026", receivedAt, "UTC")).toEqual({
      startDate: "2026-12-03",
      endDate: "2026-12-05",
      ranges: [{ startDate: "2026-12-03", endDate: "2026-12-05" }],
      usedTodayFallback: false,
      missingMonth: false,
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
      missingMonth: false,
    });
    expect(parseLeaveEmailDates("On 31 February 2026", receivedAt, "UTC")).toEqual({
      startDate: "2026-11-26",
      endDate: "2026-11-26",
      ranges: [{ startDate: "2026-11-26", endDate: "2026-11-26" }],
      usedTodayFallback: true,
      missingMonth: false,
    });
  });

  it("defaults to the received date when no date is mentioned", () => {
    expect(parseLeaveEmailDates("I am away", receivedAt, "UTC")).toEqual({
      startDate: "2026-11-26",
      endDate: "2026-11-26",
      ranges: [{ startDate: "2026-11-26", endDate: "2026-11-26" }],
      usedTodayFallback: true,
      missingMonth: false,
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
      missingMonth: false,
    });
  });
});

describe("structured leave emails", () => {
  const types = [
    { id: "casual", name: "Casual Leave", code: "CL", status: "active", compOff: false },
    { id: "optional", name: "Optional Leave", code: "OL", status: "active", compOff: false },
    { id: "sick", name: "Sick Leave", code: "SL", status: "active", compOff: false },
  ];

  it("uses the received local day across a month boundary", () => {
    const received = new Date("2026-11-30T12:00:00.000Z");
    expect(parseLeaveEmailDates("Dates: today", received, "Asia/Kolkata").startDate).toBe(
      "2026-11-30",
    );
    expect(parseLeaveEmailDates("Dates: tomorrow", received, "Asia/Kolkata").startDate).toBe(
      "2026-12-01",
    );
  });

  it("asks for the month when a day span does not name one", () => {
    const received = new Date("2026-12-16T10:50:00.000Z");
    expect(
      parseLeaveEmailDates(
        "i am on leave from 17-21 leave type is sick",
        received,
        "Asia/Kolkata",
      ),
    ).toMatchObject({
      ranges: [],
      usedTodayFallback: false,
      missingMonth: true,
    });
    expect(
      parseLeaveEmailDates("Dates: from 1st to 10th", received, "Asia/Kolkata"),
    ).toMatchObject({ ranges: [], missingMonth: true, usedTodayFallback: false });
    expect(
      parseLeaveEmailDates("Dates: 21st to 23rd", received, "Asia/Kolkata"),
    ).toMatchObject({ ranges: [], missingMonth: true, usedTodayFallback: false });
    const forwarded =
      "i am on leave from 17-21 leave type is sick and stop receiving mail i am on leave from 17-21 leave type is sick";
    const forwardedSegments = parseLeaveEmailSegments(forwarded, received, "Asia/Kolkata", types);
    expect(forwardedSegments.every((segment) => segment.dates.missingMonth)).toBe(true);
    expect(forwardedSegments.flatMap((segment) => segment.dates.ranges)).toEqual([]);
    expect(
      parseLeaveEmailDates(
        "Dates: 21st December to 23rd December",
        new Date("2026-12-01T12:00:00.000Z"),
        "Asia/Kolkata",
      ).ranges,
    ).toEqual([{ startDate: "2026-12-21", endDate: "2026-12-23" }]);
    expect(
      parseLeaveEmailDates(
        "Dates: 21/12 to 23/12",
        new Date("2026-12-01T12:00:00.000Z"),
        "Asia/Kolkata",
      ).ranges,
    ).toEqual([{ startDate: "2026-12-21", endDate: "2026-12-23" }]);
    expect(
      parseLeaveEmailDates(
        "I am on leave from 14 Dec to 15 Dec for a sick leave",
        new Date("2026-12-16T09:32:00.000Z"),
        "Asia/Kolkata",
      ).ranges,
    ).toEqual([{ startDate: "2026-12-14", endDate: "2026-12-15" }]);
    const afternoon = new Date("2026-12-16T10:27:00.000Z");
    const text =
      "HI TEAM I AM ON LEAVE FROM 16 DEC TO 17 DEC FOR A CASUAL LEAVE AND FROM 18 TO 23 SICK";
    const segments = parseLeaveEmailSegments(text, afternoon, "Asia/Kolkata", types);
    expect(segments.map((segment) => ({
      status: segment.resolution.status,
      type: segment.resolution.status === "selected" ? segment.resolution.leaveType.id : null,
      ranges: segment.dates.ranges,
    }))).toEqual([
      {
        status: "selected",
        type: "casual",
        ranges: [{ startDate: "2026-12-16", endDate: "2026-12-17" }],
      },
      {
        status: "selected",
        type: "sick",
        ranges: [{ startDate: "2026-12-18", endDate: "2026-12-23" }],
      },
    ]);
  });

  it("selects the named type and records an unnamed request as unpaid", () => {
    expect(resolveEmailLeaveType("Leave type: Casual Leave", types)).toMatchObject({
      status: "selected",
      leaveType: { id: "casual" },
    });
    expect(resolveEmailLeaveType("Leave type: optional", types)).toMatchObject({
      status: "selected",
      leaveType: { id: "optional" },
    });
    expect(resolveEmailLeaveType("Dates: tomorrow", types)).toMatchObject({ status: "unpaid" });
    expect(resolveEmailLeaveType("Leave type: Sick Leave", types)).toMatchObject({
      status: "selected",
      leaveType: { id: "sick" },
    });
  });
});
