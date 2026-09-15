import { describe, expect, it } from "vitest";
import {
  normalizeHolidayCalendarIds,
  validateHolidayCalendarAttachIds,
} from "./org-holiday-calendars.js";

describe("org-holiday-calendars", () => {
  it("normalizes ids and keeps first as default order", () => {
    expect(normalizeHolidayCalendarIds([" a ", "b", "a", "", "b", "c"])).toEqual([
      "a",
      "b",
      "c",
    ]);
  });

  it("rejects missing calendars", () => {
    const result = validateHolidayCalendarAttachIds(
      ["cal-1", "cal-missing"],
      [{ id: "cal-1", status: "active" }],
      [],
    );
    expect(result.ok).toBe(false);
  });

  it("rejects newly attaching an inactive calendar", () => {
    const result = validateHolidayCalendarAttachIds(
      ["cal-1"],
      [{ id: "cal-1", status: "inactive" }],
      [],
    );
    expect(result.ok).toBe(false);
  });

  it("allows keeping an already-attached inactive calendar", () => {
    const result = validateHolidayCalendarAttachIds(
      ["cal-1", "cal-2"],
      [
        { id: "cal-1", status: "inactive" },
        { id: "cal-2", status: "active" },
      ],
      ["cal-1"],
    );
    expect(result).toEqual({ ok: true });
  });
});
