import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isRecordLeaveTargetEligible } from "./record-leave-eligibility";

const roster = [
  { membershipId: "eligible", canRecordLeave: true },
  { membershipId: "view-only", canRecordLeave: false },
];

describe("Record Leave roster eligibility", () => {
  it("accepts an authorized preselected employee after the roster loads", () => {
    assert.equal(isRecordLeaveTargetEligible("eligible", roster, false, false), true);
  });

  it("validates a preselected employee from the single-member mutation lookup", () => {
    assert.equal(
      isRecordLeaveTargetEligible(
        "eligible",
        [{ membershipId: "eligible", canRecordLeave: true }],
        false,
        false,
      ),
      true,
    );
    assert.equal(
      isRecordLeaveTargetEligible(
        "eligible",
        [{ membershipId: "other", canRecordLeave: true }],
        false,
        false,
      ),
      false,
    );
  });

  it("rejects unauthorized, viewing-only, and Attendance-only targets", () => {
    assert.equal(isRecordLeaveTargetEligible("view-only", roster, false, false), false);
    assert.equal(isRecordLeaveTargetEligible("attendance-only", roster, false, false), false);
    assert.equal(isRecordLeaveTargetEligible("missing", roster, false, false), false);
  });

  it("does not assume an initial employee is authorized while loading or after a failure", () => {
    assert.equal(isRecordLeaveTargetEligible("eligible", null, true, false), false);
    assert.equal(isRecordLeaveTargetEligible("eligible", null, false, true), false);
  });

  it("does not treat an empty roster as a loading error or an eligible target", () => {
    assert.equal(isRecordLeaveTargetEligible("eligible", [], false, false), false);
    assert.equal(isRecordLeaveTargetEligible("", roster, false, false), false);
  });
});
