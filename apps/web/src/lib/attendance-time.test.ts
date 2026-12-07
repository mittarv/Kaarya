import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { attendanceWorkedMinutes, formatAttendanceHours } from "./attendance-time";

describe("attendanceWorkedMinutes", () => {
  it("accumulates live open segment on today", () => {
    const nowMs = Date.parse("2026-10-06T06:00:00.000Z");
    const mins = attendanceWorkedMinutes(
      {
        workDate: "2026-10-06",
        checkIn: "2026-10-06T04:00:00.000Z",
        checkOut: null,
        segments: [{ checkIn: "2026-10-06T04:00:00.000Z", checkOut: null }],
      },
      nowMs,
      "UTC",
    );
    assert.equal(mins, 120);
  });

  it("does not accumulate Date.now() for historical incomplete segments", () => {
    const nowMs = Date.parse("2026-10-08T06:00:00.000Z");
    const record = {
      workDate: "2026-10-05",
      checkIn: "2026-10-05T03:30:00.000Z",
      checkOut: null,
      segments: [
        { checkIn: "2026-10-05T03:30:00.000Z", checkOut: "2026-10-05T07:00:00.000Z" },
        { checkIn: "2026-10-05T08:00:00.000Z", checkOut: null },
      ],
    };
    assert.equal(attendanceWorkedMinutes(record, nowMs, "UTC"), 210);
    assert.equal(
      formatAttendanceHours(
        {
          workDate: "2026-10-05",
          checkIn: "2026-10-05T03:30:00.000Z",
          checkOut: null,
          segments: [{ checkIn: "2026-10-05T03:30:00.000Z", checkOut: null }],
        },
        nowMs,
        "UTC",
      ),
      "—",
    );
  });
});
