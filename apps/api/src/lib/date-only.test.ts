import { describe, expect, it } from "vitest";
import {
  coerceDateOnly,
  endOfDayInTimeZone,
  looksMaskedValue,
  monthStartInTimeZone,
  normalizeEmployeeUpdateBody,
  startOfDayInTimeZone,
  todayInTimeZone,
  toDate,
} from "./date-only.js";

describe("date-only helpers", () => {
  it("uses the organization's calendar date and month boundary", () => {
    const now = new Date("2026-08-31T18:45:00.000Z");
    expect(todayInTimeZone("Asia/Kolkata", now)).toBe("2026-09-01");
    expect(monthStartInTimeZone("Asia/Kolkata", now)).toEqual({
      date: "2026-09-01",
      instant: new Date("2026-08-31T18:30:00.000Z"),
    });
  });

  it("converts org-local midnight through daylight saving time", () => {
    expect(startOfDayInTimeZone("2026-03-01", "America/New_York")).toEqual(
      new Date("2026-03-01T05:00:00.000Z"),
    );
  });

  it("keeps ISO dates", () => {
    expect(coerceDateOnly("2026-08-31")).toBe("2026-08-31");
    expect(toDate("2026-08-31")).toEqual(new Date("2026-08-31T00:00:00.000Z"));
  });

  it("converts DD-MM-YYYY dates", () => {
    expect(coerceDateOnly("31-08-2026")).toBe("2026-08-31");
    expect(coerceDateOnly("31/08/2026")).toBe("2026-08-31");
  });

  it("extracts the date from ISO datetimes", () => {
    expect(coerceDateOnly("2026-08-31T00:00:00.000Z")).toBe("2026-08-31");
  });

  it("treats empty values as null", () => {
    expect(coerceDateOnly("")).toBeNull();
    expect(coerceDateOnly("   ")).toBeNull();
    expect(coerceDateOnly(null)).toBeNull();
  });

  it("detects masked values", () => {
    expect(looksMaskedValue("**********")).toBe(true);
    expect(looksMaskedValue("******2688")).toBe(true);
    expect(looksMaskedValue("9876542688")).toBe(false);
  });

  it("omits masked dates and sensitive strings from employee updates", () => {
    expect(
      normalizeEmployeeUpdateBody({
        joinedOn: "31-08-2026",
        dateOfBirth: "**********",
        phone: "******2688",
        firstName: "Ada",
        customFields: { secret: "****", note: "ok" },
      }),
    ).toEqual({
      joinedOn: "2026-08-31",
      firstName: "Ada",
      customFields: { note: "ok" },
    });
  });
});
describe("endOfDayInTimeZone", () => {
  it("ends the day at local midnight, not UTC midnight", () => {
    expect(endOfDayInTimeZone("2026-10-31", "Asia/Kolkata").toISOString()).toBe(
      "2026-10-31T18:29:59.999Z",
    );
    expect(endOfDayInTimeZone("2026-10-31", "UTC").toISOString()).toBe("2026-10-31T23:59:59.999Z");
    expect(endOfDayInTimeZone("2026-03-08", "America/New_York").toISOString()).toBe(
      "2026-03-09T03:59:59.999Z",
    );
  });
});
