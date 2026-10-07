import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  adjustmentLabel,
  buildLeaveTypeOptions,
  canWithdrawOwnLeave,
  resolveSelectedLeaveType,
  withdrawDialogCopy,
} from "./leave";
import type { LeaveBalance, LeaveType } from "./types";

describe("canWithdrawOwnLeave", () => {
  const today = "2026-10-06";

  it("allows pending and approved leave that starts after today", () => {
    assert.equal(canWithdrawOwnLeave({ status: "pending", startDate: "2026-10-07" }, today), true);
    assert.equal(canWithdrawOwnLeave({ status: "approved", startDate: "2026-10-15" }, today), true);
  });

  it("blocks leave that starts today or already started", () => {
    assert.equal(canWithdrawOwnLeave({ status: "approved", startDate: today }, today), false);
    assert.equal(canWithdrawOwnLeave({ status: "pending", startDate: "2026-10-01" }, today), false);
  });

  it("blocks rejected and cancelled leave", () => {
    assert.equal(
      canWithdrawOwnLeave({ status: "rejected", startDate: "2026-10-15" }, today),
      false,
    );
    assert.equal(
      canWithdrawOwnLeave({ status: "cancelled", startDate: "2026-10-15" }, today),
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
  it("returns options with sentinel placeholder when leaveTypes exist", () => {
    const types = [{ id: "lt-1", name: "Casual Leave" }];
    const balances = [{ leaveTypeId: "lt-2", leaveTypeName: "Sick Leave" }];
    const options = buildLeaveTypeOptions(types, balances);
    assert.deepEqual(options, [
      { value: "", label: "Select Leave Type" },
      { value: "lt-1", label: "Casual Leave" },
    ]);
  });

  it("falls back to balances when leaveTypes is empty", () => {
    const balances = [{ leaveTypeId: "lt-2", leaveTypeName: "Sick Leave" }];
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
    accrualFrequency: null,
    effectiveOn: null,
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
