import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { adjustmentLabel, canWithdrawOwnLeave, withdrawDialogCopy } from "./leave";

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
