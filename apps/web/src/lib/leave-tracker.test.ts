import assert from "node:assert/strict";
import type { LeaveRequest } from "./types";
import { describe, it } from "node:test";
import {
  addDays,
  canShowLeaveDecisionActions,
  canRecordLeaveInRequestModal,
  csvCell,
  filterLeaveTypesByBalances,
  formatDays,
  halfNote,
  isLeaveTrackerVisibleStatus,
  leaveToCancelOn,
  leaveTrackerRowAction,
  monthRange,
  periodRange,
  shiftMonth,
} from "./leave-tracker";

const custom = { from: "2026-10-10", to: "2026-10-20" };

describe("periodRange", () => {
  it("covers today and the six days before it", () => {
    assert.deepEqual(periodRange("last7", "2026-10-08", custom), {
      from: "2026-10-02",
      to: "2026-10-08",
    });
  });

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

describe("csvCell", () => {
  it("neutralises cells a spreadsheet would run as formulas", () => {
    assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
    assert.equal(csvCell("+1"), "'+1");
    assert.equal(csvCell("-2"), "'-2");
    assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  });

  it("quotes commas, quotes and line breaks", () => {
    assert.equal(csvCell("a,b"), '"a,b"');
    assert.equal(csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(csvCell("line\r\nbreak"), '"line\r\nbreak"');
  });

  it("leaves plain values and numbers alone", () => {
    assert.equal(csvCell("Annual leave"), "Annual leave");
    assert.equal(csvCell(1.5), "1.5");
    assert.equal(csvCell(null), "");
  });
});

describe("leaveTrackerRowAction", () => {
  it("shows Review only when the backend marks a pending request as approvable", () => {
    assert.equal(
      leaveTrackerRowAction({
        canApprove: false,
        status: "pending",
      }),
      "view",
    );
    assert.equal(
      leaveTrackerRowAction({
        canApprove: true,
        status: "pending",
      }),
      "review",
    );
    assert.equal(
      leaveTrackerRowAction({
        canApprove: true,
        status: "approved",
      }),
      "view",
    );
    assert.equal(
      leaveTrackerRowAction({
        canApprove: false,
        status: "pending",
      }),
      "view",
    );
  });

  it("shows modal decisions only for an authoritative approvable review row", () => {
    assert.equal(
      canShowLeaveDecisionActions({ mode: "review", canApprove: true, status: "pending" }),
      true,
    );
    assert.equal(
      canShowLeaveDecisionActions({ mode: "review", canApprove: false, status: "pending" }),
      false,
    );
    assert.equal(
      canShowLeaveDecisionActions({ mode: "view", canApprove: true, status: "pending" }),
      false,
    );
    assert.equal(
      canShowLeaveDecisionActions({ mode: "review", canApprove: true, status: "approved" }),
      false,
    );
  });

  it("shows only approved, pending, and rejected statuses in Leave Tracker", () => {
    assert.equal(isLeaveTrackerVisibleStatus("approved"), true);
    assert.equal(isLeaveTrackerVisibleStatus("pending"), true);
    assert.equal(isLeaveTrackerVisibleStatus("rejected"), true);
    assert.equal(isLeaveTrackerVisibleStatus("cancelled"), false);
  });

  it("enables Record leave inside approved, rejected, and pending modals when permitted", () => {
    assert.equal(canRecordLeaveInRequestModal(true, "approved"), true);
    assert.equal(canRecordLeaveInRequestModal(true, "rejected"), true);
    assert.equal(canRecordLeaveInRequestModal(true, "pending"), true);
    assert.equal(canRecordLeaveInRequestModal(true, "cancelled"), false);
    assert.equal(canRecordLeaveInRequestModal(false, "approved"), false);
  });

  it("offers Cancel leave only on a date with approved leave the viewer may cancel", () => {
    const row = (id: string, startDate: string, endDate: string, canCancel: boolean) =>
      ({ id, startDate, endDate, canCancel }) as LeaveRequest;
    const rows = [
      row("morning", "2026-11-17", "2026-11-17", true),
      row("trip", "2026-11-16", "2026-11-18", true),
      row("rejected", "2026-11-20", "2026-11-20", false),
    ];
    assert.equal(leaveToCancelOn(rows, "2026-11-18", "rejected")?.id, "trip");
    assert.equal(leaveToCancelOn(rows, "2026-11-17", "trip")?.id, "trip");
    assert.equal(leaveToCancelOn(rows, "2026-11-19", "trip"), null);
    assert.equal(leaveToCancelOn(rows, "2026-11-20", "trip"), null);
    assert.equal(leaveToCancelOn(rows, null, "trip"), null);
  });

  it("filters leave types strictly by loaded balances and returns none when balances are loaded with length 0", () => {
    const allTypes = [
      { id: "lt-annual", name: "Annual Leave" },
      { id: "lt-sick", name: "Sick Leave" },
    ];
    assert.deepEqual(filterLeaveTypesByBalances(allTypes, null), allTypes);
    assert.deepEqual(filterLeaveTypesByBalances(allTypes, []), []);
    assert.deepEqual(filterLeaveTypesByBalances(allTypes, [{ leaveTypeId: "lt-sick" }]), [
      { id: "lt-sick", name: "Sick Leave" },
    ]);
  });
});
