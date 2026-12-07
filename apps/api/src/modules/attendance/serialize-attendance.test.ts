import { describe, expect, it } from "vitest";
import { serializeAttendanceRecord } from "./serialize-attendance.js";

describe("serializeAttendanceRecord", () => {
  it("preserves segment source and defaults missing source to web", () => {
    const record = {
      id: "rec-1",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-11-18T00:00:00.000Z"),
      shiftTypeId: null,
      leaveRequestId: null,
      checkIn: new Date("2026-11-18T09:00:00.000Z"),
      checkOut: new Date("2026-11-18T18:00:00.000Z"),
      status: "present",
      statusNote: null,
      statusSource: "biometric",
      locked: false,
      createdAt: new Date("2026-11-18T09:00:00.000Z"),
      updatedAt: new Date("2026-11-18T18:00:00.000Z"),
      segments: [
        {
          id: "seg-1",
          checkIn: new Date("2026-11-18T09:00:00.000Z"),
          checkOut: new Date("2026-11-18T13:00:00.000Z"),
          source: "biometric",
        },
        {
          id: "seg-2",
          checkIn: new Date("2026-11-18T14:00:00.000Z"),
          checkOut: new Date("2026-11-18T18:00:00.000Z"),
          source: null,
        },
      ],
    };

    const serialized = serializeAttendanceRecord(record);

    expect(serialized.segments).toHaveLength(2);
    expect(serialized.segments[0]).toEqual({
      id: "seg-1",
      checkIn: "2026-11-18T09:00:00.000Z",
      checkOut: "2026-11-18T13:00:00.000Z",
      source: "biometric",
    });
    expect(serialized.segments[1]).toEqual({
      id: "seg-2",
      checkIn: "2026-11-18T14:00:00.000Z",
      checkOut: "2026-11-18T18:00:00.000Z",
      source: "web",
    });
  });

  it("handles records with no segments gracefully", () => {
    const record = {
      id: "rec-2",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-11-18T00:00:00.000Z"),
      shiftTypeId: null,
      leaveRequestId: null,
      checkIn: null,
      checkOut: null,
      status: "absent",
      statusNote: null,
      statusSource: null,
      locked: false,
      createdAt: new Date("2026-11-18T09:00:00.000Z"),
      updatedAt: new Date("2026-11-18T09:00:00.000Z"),
    };

    const serialized = serializeAttendanceRecord(record);

    expect(serialized.segments).toEqual([]);
    expect(serialized.workedMinutes).toBeNull();
  });

  it("does not accumulate Date.now() for historical unclosed segments", () => {
    const record = {
      id: "rec-hist",
      organizationId: "org-1",
      membershipId: "mem-1",
      workDate: new Date("2026-11-18T00:00:00.000Z"),
      shiftTypeId: null,
      leaveRequestId: null,
      checkIn: new Date("2026-11-18T09:00:00.000Z"),
      checkOut: null,
      status: "present",
      statusNote: null,
      statusSource: "attendance_punch",
      locked: false,
      createdAt: new Date("2026-11-18T09:00:00.000Z"),
      updatedAt: new Date("2026-11-18T09:00:00.000Z"),
      segments: [
        {
          id: "seg-1",
          checkIn: new Date("2026-11-18T09:00:00.000Z"),
          checkOut: new Date("2026-11-18T12:00:00.000Z"),
          source: "web",
        },
        {
          id: "seg-2",
          checkIn: new Date("2026-11-18T13:00:00.000Z"),
          checkOut: null,
          source: "web",
        },
      ],
    };

    const serialized = serializeAttendanceRecord(record, {
      today: "2026-11-20",
      timeZone: "UTC",
      now: new Date("2026-11-20T10:00:00.000Z"),
    });

    expect(serialized.workedMinutes).toBe(180);
  });
});
