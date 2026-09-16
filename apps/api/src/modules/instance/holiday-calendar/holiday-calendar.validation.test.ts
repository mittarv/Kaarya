import { describe, expect, it } from "vitest";
import { HOLIDAY_CALENDAR_MESSAGES } from "./holiday-calendar.constants.js";
import {
  holidayDateMatchesYear,
  parseCalendarCreate,
  parseCalendarUpdate,
  parseHolidayCreate,
  parseHolidayDate,
  parseHolidayUpdate,
} from "./holiday-calendar.validation.js";

describe("holiday-calendar.validation", () => {
  describe("parseCalendarCreate", () => {
    it("accepts a valid calendar and normalizes country", () => {
      const result = parseCalendarCreate({
        name: "  India 2026  ",
        year: 2026,
        country: "in",
        status: "active",
      });
      expect(result.errors).toEqual({});
      expect(result.data).toEqual({
        name: "India 2026",
        year: 2026,
        country: "IN",
        status: "active",
      });
    });

    it("rejects missing fields and unsupported country", () => {
      const missing = parseCalendarCreate({});
      expect(missing.errors.name).toBe(HOLIDAY_CALENDAR_MESSAGES.nameRequired);
      expect(missing.errors.status).toBe(HOLIDAY_CALENDAR_MESSAGES.statusInvalid);
      expect(parseCalendarCreate({ name: "A", year: 1999, country: "IN" }).errors.year).toBe(
        HOLIDAY_CALENDAR_MESSAGES.yearInvalid,
      );
      expect(parseCalendarCreate({ name: "A", year: 2026, country: "ZZ" }).errors.country).toBe(
        HOLIDAY_CALENDAR_MESSAGES.countryInvalid,
      );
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
});
