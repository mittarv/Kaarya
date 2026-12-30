import { describe, expect, it } from "vitest";
import {
  leaveEmailRequestReason,
  parseLeaveEmailDates,
  parseLeaveEmailHalfDay,
  parseLeaveEmailNote,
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

  it("keeps separate ISO dates separate", () => {
    expect(
      parseLeaveEmailDates("Casual Leave on 2026-12-17, 2026-12-21", receivedAt, "UTC").ranges,
    ).toEqual([
      { startDate: "2026-12-17", endDate: "2026-12-17" },
      { startDate: "2026-12-21", endDate: "2026-12-21" },
    ]);
  });

  it("moves an omitted end year into the next year when the range crosses New Year", () => {
    const received = new Date("2026-12-16T10:00:00.000Z");
    expect(
      parseLeaveEmailDates("Casual Leave from 30 December to 2 January", received, "Asia/Kolkata")
        .ranges,
    ).toEqual([{ startDate: "2026-12-30", endDate: "2027-01-02" }]);
    expect(
      parseLeaveEmailDates(
        "Casual Leave from 30 December 2026 to 2 January 2026",
        received,
        "Asia/Kolkata",
      ).ranges,
    ).toEqual([{ startDate: "2026-12-30", endDate: "2026-01-02" }]);
    expect(
      parseLeaveEmailDates(
        "Casual Leave from 30 December 2027 to 2 January",
        received,
        "Asia/Kolkata",
      ).ranges,
    ).toEqual([{ startDate: "2027-12-30", endDate: "2028-01-02" }]);
    expect(
      parseLeaveEmailDates("Casual Leave from 21 December to 17 December", received, "Asia/Kolkata")
        .ranges,
    ).toEqual([{ startDate: "2026-12-21", endDate: "2026-12-17" }]);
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

  it("reads the copyable one-day and from-to formats", () => {
    const received = new Date("2026-12-16T10:50:00.000Z");
    const types = [
      { id: "sick", name: "Sick Leave", code: "SL", status: "active", compOff: false },
    ];
    expect(
      parseLeaveEmailSegments(
        "Date: 17 Dec\nLeave type: Sick Leave",
        received,
        "Asia/Kolkata",
        types,
      ),
    ).toMatchObject([
      {
        dates: { ranges: [{ startDate: "2026-12-17", endDate: "2026-12-17" }] },
        resolution: { status: "selected", leaveType: { id: "sick" } },
      },
    ]);
    expect(
      parseLeaveEmailSegments(
        "From: 17 Dec\nTo: 21 Dec\nLeave type: Sick Leave",
        received,
        "Asia/Kolkata",
        types,
      ),
    ).toMatchObject([
      {
        dates: { ranges: [{ startDate: "2026-12-17", endDate: "2026-12-21" }] },
        resolution: { status: "selected", leaveType: { id: "sick" } },
      },
    ]);
  });

  it("does not invent a month for a day span", () => {
    const received = new Date("2026-12-16T10:50:00.000Z");
    expect(parseLeaveEmailDates("Leave from 17-21, sick", received, "Asia/Kolkata")).toMatchObject({
      ranges: [],
      usedTodayFallback: false,
      missingMonth: true,
    });
    expect(parseLeaveEmailDates("Leave 21st to 23rd", received, "Asia/Kolkata")).toMatchObject({
      ranges: [],
      missingMonth: true,
      usedTodayFallback: false,
    });
    expect(
      parseLeaveEmailDates("Casual Leave from 17th to 21st December", received, "Asia/Kolkata"),
    ).toMatchObject({
      ranges: [{ startDate: "2026-12-17", endDate: "2026-12-21" }],
      missingMonth: false,
      usedTodayFallback: false,
    });
    expect(
      parseLeaveEmailDates(
        "Casual Leave from 17th to 21st December 2027",
        received,
        "Asia/Kolkata",
      ),
    ).toMatchObject({
      ranges: [{ startDate: "2027-12-17", endDate: "2027-12-21" }],
      missingMonth: false,
      usedTodayFallback: false,
    });
  });

  it("reads a month written on the dates, including a later span in the same email", () => {
    expect(
      parseLeaveEmailDates(
        "Leave 21 December to 23 December",
        new Date("2026-12-01T12:00:00.000Z"),
        "Asia/Kolkata",
      ).ranges,
    ).toEqual([{ startDate: "2026-12-21", endDate: "2026-12-23" }]);
    const segments = parseLeaveEmailSegments(
      "Casual leave 16 Dec to 17 Dec and sick leave from 18 to 23",
      new Date("2026-12-16T10:27:00.000Z"),
      "Asia/Kolkata",
      types,
    );
    expect(
      segments.map((segment) => ({
        type: segment.resolution.status === "selected" ? segment.resolution.leaveType.id : null,
        ranges: segment.dates.ranges,
      })),
    ).toEqual([
      { type: "casual", ranges: [{ startDate: "2026-12-16", endDate: "2026-12-17" }] },
      { type: "sick", ranges: [{ startDate: "2026-12-18", endDate: "2026-12-23" }] },
    ]);
    const continued = parseLeaveEmailSegments(
      "Casual Leave on 21 Dec and 23 Dec",
      new Date("2026-12-16T10:27:00.000Z"),
      "Asia/Kolkata",
      types,
    );
    expect(
      continued.map((segment) => ({
        type: segment.resolution.status === "selected" ? segment.resolution.leaveType.id : null,
        ranges: segment.dates.ranges,
        missingMonth: segment.dates.missingMonth,
      })),
    ).toEqual([
      {
        type: "casual",
        ranges: [{ startDate: "2026-12-21", endDate: "2026-12-21" }],
        missingMonth: false,
      },
      {
        type: "casual",
        ranges: [{ startDate: "2026-12-23", endDate: "2026-12-23" }],
        missingMonth: false,
      },
    ]);
  });

  it("keeps a reason or description for the leave request", () => {
    const email = [
      "Leave type: Casual Leave",
      "Dates: 21/12/2026 to 23/12/2026",
      "Reason: Family function",
    ].join("\n");
    expect(parseLeaveEmailNote(email)).toBe("Family function");
    expect(parseLeaveEmailNote("Description: Doctor visit\nDates: today")).toBe("Doctor visit");
    expect(
      parseLeaveEmailNote("Reason: Family function\nDescription: Out of town for a wedding"),
    ).toBe("Family function\nOut of town for a wedding");
    expect(parseLeaveEmailNote("Leave type: Casual Leave\nDates: today")).toBeNull();
    expect(leaveEmailRequestReason("Family function")).toBe("Family function");
    expect(leaveEmailRequestReason(null)).toBeNull();
  });

  it("reads a half day as the first half unless the email says the second half", () => {
    expect(parseLeaveEmailHalfDay("Leave type: Bereavement leave\nDate: 21 Dec\nHalf day")).toBe(
      "am",
    );
    expect(parseLeaveEmailHalfDay("Sick leave on 21 Dec, first half")).toBe("am");
    expect(parseLeaveEmailHalfDay("Sick leave on 21 Dec, second half")).toBe("pm");
    expect(parseLeaveEmailHalfDay("Afternoon half-day on 21 December")).toBe("pm");
    expect(parseLeaveEmailHalfDay("Leave type: Sick Leave\nDate: 21 Dec")).toBeNull();
  });

  it("selects the leave type named in the email", () => {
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
    expect(resolveEmailLeaveType("Leave type: Unpaid Leave", types)).toMatchObject({
      status: "requested-unpaid",
    });
  });

  it("selects the configured unpaid type when the email asks for unpaid leave", () => {
    const labTypes = [
      ...types,
      {
        id: "email-lop",
        name: "Unpaid leave (email)",
        code: "EMAIL_LOP",
        status: "active",
        compOff: false,
        paid: false,
      },
    ];
    const entityTypes = [
      ...types,
      {
        id: "up",
        name: "Unpaid leaves",
        code: "UP",
        status: "active",
        compOff: false,
        paid: false,
      },
      {
        id: "email-lop",
        name: "Unpaid leave (email)",
        code: "EMAIL_LOP",
        status: "active",
        compOff: false,
        paid: false,
      },
    ];
    const email = [
      "I would like to request unpaid leave for personal reasons.",
      "From: 28 Dec",
      "To: 29 Dec",
      "Leave type: Unpaid Leave",
    ].join("\n");
    expect(resolveEmailLeaveType(email, labTypes)).toMatchObject({
      status: "selected",
      leaveType: { id: "email-lop" },
    });
    expect(resolveEmailLeaveType(email, entityTypes)).toMatchObject({
      status: "selected",
      leaveType: { id: "up" },
    });
    expect(resolveEmailLeaveType("Leave type: Unpaid leaves", entityTypes)).toMatchObject({
      status: "selected",
      leaveType: { id: "up" },
    });
    const received = new Date("2026-12-23T06:57:00.000Z");
    expect(parseLeaveEmailSegments(email, received, "Asia/Kolkata", labTypes)).toEqual([
      expect.objectContaining({
        dates: expect.objectContaining({
          startDate: "2026-12-28",
          endDate: "2026-12-29",
          missingMonth: false,
          usedTodayFallback: false,
        }),
        resolution: expect.objectContaining({
          status: "selected",
          leaveType: expect.objectContaining({ id: "email-lop" }),
        }),
      }),
    ]);
    expect(resolveEmailLeaveType("I am on leave from 28 Dec to 29 Dec", labTypes)).toMatchObject({
      status: "unpaid",
    });
  });
});
