import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  attendanceStatusLabel,
  correctableDayLabel,
  correctableDays,
  describeAttendance,
  proposedInstant,
  regularizationDateBounds,
} from "./regularization";

describe("correctableDays", () => {
  const today = "2026-10-06"; // Tuesday
  const monFri = [1, 2, 3, 4, 5];

  it("leaves out holidays, weekly offs and approved leave, but not days with no check-in", () => {
    const days = correctableDays({
      today,
      workingDays: monFri,
      recordsByDate: new Map([
        ["2026-10-02", { status: "holiday" }],
        ["2026-10-05", { status: "on_leave", leaveRequestId: null }],
        ["2026-10-01", { status: "on_leave", leaveRequestId: "leave-1" }],
      ]),
    });
    assert.deepEqual(
      days.map((d) => d.date),
      ["2026-10-06", "2026-10-05", "2026-09-30"],
    );
    assert.equal(correctableDayLabel(days[1]!), "Mon, 05 Oct 2026 · No check-in");
  });

  it("leaves out days that already have a pending request", () => {
    const days = correctableDays({
      today,
      workingDays: monFri,
      recordsByDate: new Map(),
      pendingDates: new Set(["2026-10-05"]),
    });
    assert.ok(!days.some((d) => d.date === "2026-10-05"));
  });
});

describe("describeAttendance", () => {
  it("labels the status and joins times", () => {
    assert.equal(attendanceStatusLabel("half_day"), "Half day");
    assert.equal(describeAttendance({}), "—");
    assert.equal(describeAttendance({ status: "present" }), "Present");
    assert.match(
      describeAttendance({ status: "present", checkIn: "2026-10-02T04:00:00.000Z" }),
      /^Present · \d{2}:\d{2}\s(AM|PM) – —$/,
    );
  });
});

describe("regularizationDateBounds", () => {
  it("allows the last seven days including today", () => {
    assert.deepEqual(regularizationDateBounds("2026-10-06"), {
      min: "2026-09-30",
      max: "2026-10-06",
    });
  });

  it("crosses month and year boundaries", () => {
    assert.deepEqual(regularizationDateBounds("2026-01-03"), {
      min: "2025-12-28",
      max: "2026-01-03",
    });
  });
});

describe("proposedInstant", () => {
  it("returns null until both a day and a time are picked", () => {
    assert.equal(proposedInstant("", "09:30"), null);
    assert.equal(proposedInstant("2026-10-06", ""), null);
  });

  it("builds an ISO instant on the picked day", () => {
    const iso = proposedInstant("2026-10-06", "09:30");
    assert.ok(iso);
    assert.equal(new Date(iso).getTime(), new Date("2026-10-06T09:30").getTime());
  });
});
