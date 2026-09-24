import { describe, expect, it } from "vitest";
import { isLateAgainstShift, resolveAttendanceStatus } from "./attendance-day-engine.js";

const monFri = [1, 2, 3, 4, 5];

describe("resolveAttendanceStatus", () => {
  it("prefers weekly off over holiday and leave", () => {
    const result = resolveAttendanceStatus({
      workDate: "2026-09-20", // Sunday
      workingDays: monFri,
      holidayDates: new Set(["2026-09-20"]),
      approvedLeave: {
        id: "leave-1",
        startDate: "2026-09-20",
        endDate: "2026-09-20",
        startHalfDay: null,
        endHalfDay: null,
      },
      checkIn: null,
      checkOut: null,
      shift: null,
    });
    expect(result).toEqual({
      status: "weekly_off",
      leaveRequestId: null,
      statusSource: "engine",
    });
  });

  it("emits holiday only when the date is in the attached set", () => {
    const result = resolveAttendanceStatus({
      workDate: "2026-09-23", // Wednesday
      workingDays: monFri,
      holidayDates: new Set(["2026-09-23"]),
      approvedLeave: null,
      checkIn: new Date("2026-09-23T04:00:00.000Z"),
      checkOut: null,
      shift: null,
    });
    expect(result.status).toBe("holiday");
  });

  it("marks on_leave before punches when full-day leave is approved", () => {
    const result = resolveAttendanceStatus({
      workDate: "2026-09-23",
      workingDays: monFri,
      holidayDates: new Set(),
      approvedLeave: {
        id: "leave-2",
        startDate: "2026-09-22",
        endDate: "2026-09-24",
        startHalfDay: null,
        endHalfDay: null,
      },
      checkIn: new Date("2026-09-23T04:00:00.000Z"),
      checkOut: null,
      shift: null,
    });
    expect(result).toEqual({
      status: "on_leave",
      leaveRequestId: "leave-2",
      statusSource: "engine",
    });
  });

  it("marks half_day for AM/PM leave on a single day", () => {
    const result = resolveAttendanceStatus({
      workDate: "2026-09-23",
      workingDays: monFri,
      holidayDates: new Set(),
      approvedLeave: {
        id: "leave-3",
        startDate: "2026-09-23",
        endDate: "2026-09-23",
        startHalfDay: "am",
        endHalfDay: null,
      },
      checkIn: null,
      checkOut: null,
      shift: null,
    });
    expect(result.status).toBe("half_day");
    expect(result.leaveRequestId).toBe("leave-3");
  });

  it("marks absent when no punch on a working day", () => {
    const result = resolveAttendanceStatus({
      workDate: "2026-09-23",
      workingDays: monFri,
      holidayDates: new Set(),
      approvedLeave: null,
      checkIn: null,
      checkOut: null,
      shift: null,
    });
    expect(result.status).toBe("absent");
  });

  it("applies shift lateMarkRule after grace", () => {
    const result = resolveAttendanceStatus({
      workDate: "2026-09-23",
      workingDays: monFri,
      holidayDates: new Set(),
      approvedLeave: null,
      checkIn: new Date("2026-09-23T04:20:00.000Z"), // 04:20 UTC vs 04:00 start + 10 grace
      checkOut: null,
      timeZone: "UTC",
      shift: {
        id: "shift-1",
        startTime: "04:00",
        endTime: "13:00",
        lateMarkRule: { v: 1, graceMinutes: 10, afterMarksLate: 1 },
      },
    });
    expect(result.status).toBe("late");
  });

  it("marks present when check-in is within grace", () => {
    const result = resolveAttendanceStatus({
      workDate: "2026-09-23",
      workingDays: monFri,
      holidayDates: new Set(),
      approvedLeave: null,
      checkIn: new Date("2026-09-23T04:05:00.000Z"),
      checkOut: null,
      timeZone: "UTC",
      shift: {
        id: "shift-1",
        startTime: "04:00",
        endTime: "13:00",
        lateMarkRule: { v: 1, graceMinutes: 10, afterMarksLate: 1 },
      },
    });
    expect(result.status).toBe("present");
  });

  it("compares punches in the org timezone, not UTC", () => {
    // 03:41 UTC = 09:11 Asia/Kolkata; shift 09:00 + 10 grace → late
    const late = resolveAttendanceStatus({
      workDate: "2026-09-23",
      workingDays: monFri,
      holidayDates: new Set(),
      approvedLeave: null,
      checkIn: new Date("2026-09-23T03:41:00.000Z"),
      checkOut: null,
      timeZone: "Asia/Kolkata",
      shift: {
        id: "shift-1",
        startTime: "09:00",
        endTime: "18:00",
        lateMarkRule: { v: 1, graceMinutes: 10, afterMarksLate: 1 },
      },
    });
    expect(late.status).toBe("late");

    // 03:40 UTC = 09:10 Asia/Kolkata → within grace
    const onTime = resolveAttendanceStatus({
      workDate: "2026-09-23",
      workingDays: monFri,
      holidayDates: new Set(),
      approvedLeave: null,
      checkIn: new Date("2026-09-23T03:40:00.000Z"),
      checkOut: null,
      timeZone: "Asia/Kolkata",
      shift: {
        id: "shift-1",
        startTime: "09:00",
        endTime: "18:00",
        lateMarkRule: { v: 1, graceMinutes: 10, afterMarksLate: 1 },
      },
    });
    expect(onTime.status).toBe("present");
  });
});

describe("isLateAgainstShift", () => {
  it("compares check-in minutes to shift start + grace in the given timezone", () => {
    expect(isLateAgainstShift(new Date("2026-09-23T04:11:00.000Z"), "04:00", 10, "UTC")).toBe(true);
    expect(isLateAgainstShift(new Date("2026-09-23T04:10:00.000Z"), "04:00", 10, "UTC")).toBe(
      false,
    );
    expect(
      isLateAgainstShift(new Date("2026-09-23T03:41:00.000Z"), "09:00", 10, "Asia/Kolkata"),
    ).toBe(true);
  });
});
