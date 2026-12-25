import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adjustAmountIssue,
  adjustmentLabel,
  buildLeaveTypeOptions,
  canWithdrawOwnLeave,
  leaveYearLabel,
  resolveSelectedLeaveType,
  withdrawDialogCopy,
} from "./leave";
import type { LeaveBalance, LeaveType } from "./types";

describe("adjustAmountIssue", () => {
  const strict = { negativeBalanceAllowed: false };
  const balance = { balance: "15.00", available: "15.00" };

  it("rejects 0 and removals past the available balance", () => {
    assert.equal(adjustAmountIssue("0", strict, balance), "Enter an amount other than 0.");
    assert.equal(
      adjustAmountIssue("-20", strict, balance),
      "You can remove at most 15 days (available balance).",
    );
    assert.equal(
      adjustAmountIssue("-1", strict, { balance: "15.00", available: "-2.50" }),
      "You can remove at most 0 days (available balance).",
    );
  });

  it("allows credits, exact removals, and negative balances when the type allows them", () => {
    assert.equal(adjustAmountIssue("5", strict, balance), null);
    assert.equal(adjustAmountIssue("-15", strict, balance), null);
    assert.equal(adjustAmountIssue("-20", { negativeBalanceAllowed: true }, balance), null);
    assert.equal(adjustAmountIssue("", strict, balance), null);
  });
});

describe("leaveYearLabel", () => {
  it("shows the leave year and the renewal date", () => {
    assert.equal(
      leaveYearLabel([
        { compOff: true, cycleStart: "2026-01-01", cycleEnd: "2026-12-31" },
        { compOff: false, cycleStart: "2026-08-10", cycleEnd: "2027-08-09" },
      ]),
      "Leave year 10 Aug 2026 – 9 Aug 2027 · renews 10 Aug 2027",
    );
  });

  it("shows nothing before the joining date", () => {
    assert.equal(leaveYearLabel([{ compOff: false, cycleStart: null, cycleEnd: null }]), null);
  });

  it("names a fixed-day reset as a cycle", () => {
    assert.equal(
      leaveYearLabel([
        { compOff: false, cycleStart: "2026-08-01", cycleEnd: "2026-08-10", resetIntervalDays: 10 },
      ]),
      "Leave cycle 1 Aug 2026 – 10 Aug 2026 · renews 11 Aug 2026",
    );
  });
});

describe("canWithdrawOwnLeave", () => {
  it("never allows leave from an earlier entity", () => {
    const row = { status: "approved", startDate: "2026-12-04", fromEntity: "Alpha" } as const;
    assert.equal(canWithdrawOwnLeave(row, "2026-12-02"), false);
  });

  const today = "2026-11-25";

  it("allows pending and approved leave only before its start date", () => {
    assert.equal(
      canWithdrawOwnLeave({ status: "pending", startDate: "2026-12-04" }, "2026-12-02"),
      true,
    );
    assert.equal(
      canWithdrawOwnLeave({ status: "pending", startDate: "2026-12-04" }, "2026-12-03"),
      true,
    );
    assert.equal(
      canWithdrawOwnLeave({ status: "approved", startDate: "2026-12-04" }, "2026-12-02"),
      true,
    );
    assert.equal(
      canWithdrawOwnLeave({ status: "approved", startDate: "2026-12-04" }, "2026-12-03"),
      true,
    );
  });

  it("blocks leave on and after its start date, including multi-day leave", () => {
    assert.equal(
      canWithdrawOwnLeave({ status: "approved", startDate: "2026-12-04" }, "2026-12-04"),
      false,
    );
    assert.equal(
      canWithdrawOwnLeave({ status: "approved", startDate: "2026-12-04" }, "2026-12-05"),
      false,
    );
    assert.equal(
      canWithdrawOwnLeave({ status: "pending", startDate: "2026-12-04" }, "2026-12-04"),
      false,
    );
    assert.equal(
      canWithdrawOwnLeave({ status: "approved", startDate: "2026-12-03" }, "2026-12-03"),
      false,
    );
  });

  it("hides withdraw while leave auto-approval is on", () => {
    assert.equal(
      canWithdrawOwnLeave({ status: "pending", startDate: "2026-12-04" }, "2026-12-02", true),
      false,
    );
    assert.equal(
      canWithdrawOwnLeave({ status: "approved", startDate: "2026-12-04" }, "2026-12-02", true),
      false,
    );
  });

  it("blocks rejected and cancelled leave", () => {
    assert.equal(
      canWithdrawOwnLeave({ status: "rejected", startDate: "2026-12-04" }, today),
      false,
    );
    assert.equal(
      canWithdrawOwnLeave({ status: "cancelled", startDate: "2026-12-04" }, today),
      false,
    );
  });
});

describe("adjustmentLabel", () => {
  it("shows added or removed days and nothing when unchanged", () => {
    assert.equal(adjustmentLabel({ adjusted: "2.00" }), "2 added");
    assert.equal(adjustmentLabel({ adjusted: "1.50" }), "1.5 added");
    assert.equal(adjustmentLabel({ adjusted: "-1.00" }), "1 removed");
    assert.equal(adjustmentLabel({ adjusted: "0.00" }), null);
    assert.equal(adjustmentLabel({}), null);
  });
});

describe("withdrawDialogCopy", () => {
  const base = { startDate: "2026-10-15", endDate: "2026-10-16", dayCount: "2.00" };

  it("does not call approved leave a request", () => {
    const copy = withdrawDialogCopy({
      ...base,
      status: "approved",
      leaveType: { name: "Optional" },
    });
    assert.equal(copy.title, "Withdraw approved leave?");
    assert.doesNotMatch(copy.description, /request/i);
    assert.match(copy.description, /2 days returned/);
  });

  it("calls pending leave a request", () => {
    const copy = withdrawDialogCopy({ ...base, status: "pending" });
    assert.equal(copy.title, "Withdraw leave request?");
  });
});

describe("buildLeaveTypeOptions", () => {
  it("includes only assigned balances even when other leave policies exist", () => {
    const types = [{ id: "lt-1", name: "Casual Leave" }];
    const balances = [{ leaveTypeId: "lt-2", leaveTypeName: "Sick Leave", status: "active" }];
    const options = buildLeaveTypeOptions(types, balances);
    assert.deepEqual(options, [
      { value: "", label: "Select Leave Type" },
      { value: "lt-2", label: "Sick Leave" },
    ]);
  });

  it("falls back to balances when leaveTypes is empty", () => {
    const balances = [{ leaveTypeId: "lt-2", leaveTypeName: "Sick Leave", status: "active" }];
    const options = buildLeaveTypeOptions([], balances);
    assert.deepEqual(options, [
      { value: "", label: "Select Leave Type" },
      { value: "lt-2", label: "Sick Leave" },
    ]);
  });

  it("returns only placeholder when both lists are empty", () => {
    const options = buildLeaveTypeOptions([], []);
    assert.deepEqual(options, [{ value: "", label: "Select Leave Type" }]);
  });

  it("excludes inactive assigned leave from request options", () => {
    const options = buildLeaveTypeOptions(
      [],
      [
        { leaveTypeId: "lt-1", leaveTypeName: "Old Leave", status: "inactive" },
        { leaveTypeId: "lt-2", leaveTypeName: "Sick Leave", status: "active" },
      ],
    );
    assert.deepEqual(options, [
      { value: "", label: "Select Leave Type" },
      { value: "lt-2", label: "Sick Leave" },
    ]);
  });
});

describe("resolveSelectedLeaveType", () => {
  const dummyType: LeaveType = {
    id: "lt-1",
    name: "Casual Leave",
    code: "CL",
    description: null,
    paid: true,
    annualAllowance: 12,
    minNoticeDays: 2,
    carryForward: false,
    maxCarryForward: null,
    negativeBalanceAllowed: false,
    halfDayAllowed: true,
    status: "active",
  };

  const dummyBalance: LeaveBalance = {
    leaveTypeId: "lt-2",
    leaveTypeName: "Sick Leave",
    leaveTypeCode: "SL",
    balance: "10.00",
    paid: false,
    annualAllowance: 10,
    minNoticeDays: 0,
  };

  it("returns undefined for empty leaveTypeId sentinel", () => {
    assert.equal(resolveSelectedLeaveType("", [dummyType], dummyBalance), undefined);
  });

  it("returns matching type from leaveTypes list", () => {
    const resolved = resolveSelectedLeaveType("lt-1", [dummyType], dummyBalance);
    assert.equal(resolved?.id, "lt-1");
    assert.equal(resolved?.name, "Casual Leave");
  });

  it("falls back to balance data when leaveTypes does not have the type", () => {
    const resolved = resolveSelectedLeaveType("lt-2", [dummyType], dummyBalance);
    assert.equal(resolved?.id, "lt-2");
    assert.equal(resolved?.name, "Sick Leave");
    assert.equal(resolved?.code, "SL");
    assert.equal(resolved?.paid, false);
    assert.equal(resolved?.annualAllowance, 10);
    assert.equal(resolved?.minNoticeDays, 0);
  });

  it("returns undefined when neither contains the type", () => {
    assert.equal(resolveSelectedLeaveType("lt-99", [dummyType], dummyBalance), undefined);
  });
});
