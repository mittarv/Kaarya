import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { joinTime, splitTime } from "@hrms/ui/time";
import { formatDateTime12 } from "./shift-time";

describe("12-hour time entry", () => {
  it("keeps every minute of the day the same after splitting and joining", () => {
    for (let total = 0; total < 24 * 60; total += 1) {
      const pad = (part: number) => String(part).padStart(2, "0");
      const time = `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
      assert.equal(joinTime(splitTime(time)), time);
    }
  });

  it("shows midnight as 12 AM and noon as 12 PM", () => {
    assert.deepEqual(splitTime("00:05"), { hour: "12", minute: "05", period: "AM" });
    assert.deepEqual(splitTime("12:00:00"), { hour: "12", minute: "00", period: "PM" });
  });

  it("stays empty for a missing, malformed or half-chosen time", () => {
    for (const value of ["", "9:00", "25:00", "undefined"]) {
      assert.equal(joinTime(splitTime(value)), "");
    }
    assert.equal(joinTime({ hour: "06", minute: "30", period: "" }), "");
  });
});

describe("formatDateTime12", () => {
  it("always uses AM and PM", () => {
    assert.match(formatDateTime12("2026-12-28T18:30:05"), /^28 Dec 2026, 06:30\sPM$/);
    assert.match(formatDateTime12("2026-12-28T00:30:05", true), /^28 Dec 2026, 12:30:05\sAM$/);
    assert.equal(formatDateTime12("nonsense"), "—");
  });
});
