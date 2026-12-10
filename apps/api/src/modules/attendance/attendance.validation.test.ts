import { describe, expect, it } from "vitest";
import {
  parseCreateRegularization,
  parseListQuery,
  parseSubmitMissedCheckout,
} from "./attendance.validation.js";

describe("parseListQuery", () => {
  it("can filter legacy absent records without allowing absent as a proposed status", () => {
    const result = parseListQuery({ status: "absent" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.values.status).toBe("absent");
    expect(
      parseCreateRegularization({
        workDate: "2026-10-05",
        proposedStatus: "absent",
        reason: "x",
      }).ok,
    ).toBe(false);
  });
});

describe("parseCreateRegularization", () => {
  it("accepts a work date when the day has no attendance record yet", () => {
    const result = parseCreateRegularization({
      workDate: "2026-10-05",
      proposedCheckIn: "2026-10-05T03:30:00.000Z",
      reason: "Forgot to check in",
    });
    expect(result.ok).toBe(true);
  });

  it("still accepts an existing record id", () => {
    const result = parseCreateRegularization({
      attendanceRecordId: "rec-1",
      proposedStatus: "present",
      reason: "Was in office",
    });
    expect(result.ok).toBe(true);
  });

  it("only allows working-day statuses to be proposed", () => {
    for (const proposedStatus of ["holiday", "weekly_off", "on_leave", "absent"]) {
      const result = parseCreateRegularization({
        workDate: "2026-10-05",
        proposedStatus,
        reason: "x",
      });
      expect(result.ok).toBe(false);
    }
    expect(
      parseCreateRegularization({ workDate: "2026-10-05", proposedStatus: "half_day", reason: "x" })
        .ok,
    ).toBe(true);
  });

  it("requires a record id or a work date", () => {
    const result = parseCreateRegularization({ proposedStatus: "present", reason: "x" });
    expect(result).toEqual({ ok: false, message: "Pick the day you want to correct." });
  });

  it("rejects check-out at or before check-in", () => {
    const result = parseCreateRegularization({
      workDate: "2026-10-05",
      proposedCheckIn: "2026-10-05T12:00:00.000Z",
      proposedCheckOut: "2026-10-05T09:00:00.000Z",
      reason: "x",
    });
    expect(result).toEqual({ ok: false, message: "Check-out must be after check-in." });
  });
});

describe("parseSubmitMissedCheckout", () => {
  it("accepts a valid missed checkout payload", () => {
    const result = parseSubmitMissedCheckout({
      attendanceRecordId: "rec-1",
      checkOut: "2026-10-05T12:45:00.000Z",
      reason: "Forgot to punch out before leaving",
    });
    expect(result.ok).toBe(true);
  });

  it("accepts omitted, empty, null, or whitespace-only reason and normalizes to null", () => {
    const omitted = parseSubmitMissedCheckout({
      attendanceRecordId: "rec-1",
      checkOut: "2026-10-05T12:45:00.000Z",
    });
    expect(omitted).toEqual({
      ok: true,
      values: {
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-05T12:45:00.000Z",
        reason: null,
      },
    });

    const whitespace = parseSubmitMissedCheckout({
      attendanceRecordId: "rec-1",
      checkOut: "2026-10-05T12:45:00.000Z",
      reason: "   ",
    });
    expect(whitespace).toEqual({
      ok: true,
      values: {
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-05T12:45:00.000Z",
        reason: null,
      },
    });

    const nullable = parseSubmitMissedCheckout({
      attendanceRecordId: "rec-1",
      checkOut: "2026-10-05T12:45:00.000Z",
      reason: null,
    });
    expect(nullable).toEqual({
      ok: true,
      values: {
        attendanceRecordId: "rec-1",
        checkOut: "2026-10-05T12:45:00.000Z",
        reason: null,
      },
    });
  });

  it("rejects invalid timestamp", () => {
    expect(
      parseSubmitMissedCheckout({
        attendanceRecordId: "rec-1",
        checkOut: "not-a-timestamp",
        reason: "Forgot",
      }).ok,
    ).toBe(false);
  });
});
