import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  addDays,
  formatDays,
  halfNote,
  monthRange,
  periodRange,
  shiftMonth,
} from "./leave-tracker";

const custom = { from: "2026-10-10", to: "2026-10-20" };

describe("periodRange", () => {
  it("covers Monday to Sunday for this week", () => {
    assert.deepEqual(periodRange("week", "2026-10-08", custom), {
      from: "2026-10-05",
      to: "2026-10-11",
    });
  });

  it("returns no limit for any time and the given range for custom", () => {
    assert.equal(periodRange("any", "2026-10-08", custom), null);
    assert.deepEqual(periodRange("custom", "2026-10-08", custom), custom);
  });

  it("uses the whole calendar month", () => {
    assert.deepEqual(periodRange("month", "2026-02-14", custom), {
      from: "2026-02-01",
      to: "2026-02-28",
    });
  });
});

describe("date helpers", () => {
  it("crosses month and year boundaries", () => {
    assert.equal(addDays("2026-12-31", 1), "2027-01-01");
    assert.equal(shiftMonth("2026-01", -1), "2025-12");
    assert.deepEqual(monthRange("2028-02"), { from: "2028-02-01", to: "2028-02-29" });
  });
});

describe("halfNote", () => {
  const base = { startDate: "2026-10-01", endDate: "2026-10-01" };

  it("describes a single half day", () => {
    assert.equal(
      halfNote({ ...base, startHalfDay: "am", endHalfDay: null }),
      "Half day, first half",
    );
  });

  it("treats both halves of one day as a full day", () => {
    assert.equal(halfNote({ ...base, startHalfDay: "am", endHalfDay: "pm" }), null);
  });

  it("describes half-day ends of a longer range", () => {
    assert.equal(
      halfNote({
        startDate: "2026-10-01",
        endDate: "2026-10-03",
        startHalfDay: "pm",
        endHalfDay: "am",
      }),
      "Starts second half, ends first half",
    );
  });
});

describe("formatDays", () => {
  it("drops trailing zeros and pluralises", () => {
    assert.equal(formatDays("1.00"), "1 day");
    assert.equal(formatDays("1.50"), "1.5 days");
    assert.equal(formatDays("0.25"), "0.25 days");
  });
});
