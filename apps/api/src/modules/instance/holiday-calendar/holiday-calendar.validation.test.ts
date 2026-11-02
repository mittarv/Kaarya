import { describe, expect, it } from "vitest";
import { HOLIDAY_CALENDAR_MESSAGES } from "./holiday-calendar.constants.js";
import {
  holidayDateMatchesYear,
  parseCalendarCreate,
  parseCalendarUpdate,
  parseHolidayCreate,
  parseHolidayDate,
  parseHolidayUpdate,
  shiftHolidayDateToYear,
} from "./holiday-calendar.validation.js";

describe("holiday-calendar.validation", () => {
  describe("parseCalendarCreate", () => {
    it("accepts a valid calendar and normalizes country", () => {
      const year = new Date().getFullYear();
      const result = parseCalendarCreate({
        name: "India FY",
        year,
        country: "in",
      });
      expect(result.errors).toEqual({});
      expect(result.data).toEqual({
        name: "India FY",
        year,
        country: "IN",
        status: "active",
      });
    });

    it("rejects missing fields, past years, and unsupported country", () => {
      const missing = parseCalendarCreate({});
      expect(missing.errors.name).toBe(HOLIDAY_CALENDAR_MESSAGES.nameRequired);
      expect(missing.errors.year).toBe(HOLIDAY_CALENDAR_MESSAGES.yearRequired);
      expect(missing.errors.country).toBe(HOLIDAY_CALENDAR_MESSAGES.countryRequired);
      expect(missing.errors.status).toBeUndefined();
      expect(parseCalendarCreate({ name: "India", year: 1999, country: "IN" }).errors.year).toBe(
        HOLIDAY_CALENDAR_MESSAGES.yearInvalid,
      );
      expect(
        parseCalendarCreate({
          name: "India",
          year: new Date().getFullYear() - 1,
          country: "IN",
        }).errors.year,
      ).toBe(HOLIDAY_CALENDAR_MESSAGES.yearNotCurrentOrFuture);
      expect(
        parseCalendarCreate({
          name: "Unknown",
          year: new Date().getFullYear(),
          country: "ZZ",
        }).errors.country,
      ).toBe(HOLIDAY_CALENDAR_MESSAGES.countryInvalid);
    });
  });

  describe("parseCalendarUpdate", () => {
    it("parses confirmCountryChange", () => {
      const result = parseCalendarUpdate({ country: "US", confirmCountryChange: true });
      expect(result.errors).toEqual({});
      expect(result.data).toEqual({ country: "US", confirmCountryChange: true });
    });
  });

  describe("holidays", () => {
    it("parses holiday types and rejects invalid dates", () => {
      const ok = parseHolidayCreate({
        name: "Republic Day",
        date: "2026-01-26",
        holidayType: "public",
        description: "National holiday",
      });
      expect(ok.data?.holidayType).toBe("public");
      expect(ok.data?.description).toBe("National holiday");

      expect(parseHolidayDate("2026-02-30")).toBeNull();
      expect(
        parseHolidayCreate({ name: "X", date: "2026-01-01", holidayType: "flex" }).errors
          .holidayType,
      ).toBe(HOLIDAY_CALENDAR_MESSAGES.holidayTypeInvalid);
    });

    it("accepts type alias and year matching helper", () => {
      const ok = parseHolidayUpdate({ type: "optional", date: "2026-12-25" });
      expect(ok.data?.holidayType).toBe("optional");
      expect(holidayDateMatchesYear("2026-12-25", 2026)).toBe(true);
      expect(holidayDateMatchesYear("2025-12-25", 2026)).toBe(false);
    });
  });

  describe("shiftHolidayDateToYear", () => {
    it("keeps the month and day and clamps leap day", () => {
      expect(shiftHolidayDateToYear("2024-01-26", 2027)).toBe("2027-01-26");
      expect(shiftHolidayDateToYear("2024-02-29", 2027)).toBe("2027-02-28");
    });
  });
});
