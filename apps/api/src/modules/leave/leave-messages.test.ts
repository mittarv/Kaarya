import { describe, expect, it } from "vitest";
import { noticeMessage, noWorkingDaysMessage } from "./leave.service.js";

const weekdays = [1, 2, 3, 4, 5];

describe("noWorkingDaysMessage", () => {
  it("names the weekend days when the range is only a weekend", () => {
    expect(noWorkingDaysMessage("2026-10-10", "2026-10-11", new Set(), weekdays)).toBe(
      "You cannot apply this leave on weekends (Saturday or Sunday).",
    );
  });

  it("calls out a holiday that falls on a working day", () => {
    expect(
      noWorkingDaysMessage("2026-10-02", "2026-10-02", new Set(["2026-10-02"]), weekdays),
    ).toBe("You cannot apply this leave on a holiday.");
  });

  it("mentions both when the range mixes weekends and holidays", () => {
    expect(
      noWorkingDaysMessage("2026-10-02", "2026-10-04", new Set(["2026-10-02"]), weekdays),
    ).toBe("You cannot apply this leave on weekends or holidays. Pick at least one working day.");
  });

  it("uses weekly off days when the off days are not Saturday or Sunday", () => {
    expect(noWorkingDaysMessage("2026-10-09", "2026-10-09", new Set(), [0, 1, 2, 3, 4])).toBe(
      "You cannot apply this leave on weekly off days (Friday or Saturday).",
    );
  });
});

describe("noticeMessage", () => {
  it("matches the tms wording", () => {
    expect(noticeMessage(14, 1)).toBe(
      "You must apply at least 14 days before the leave start date. Current gap: 1 days.",
    );
  });
});
