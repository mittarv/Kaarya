import assert from "node:assert/strict";
import { test } from "node:test";
import { exitStageState } from "./exit-pipeline";

test("recognizes older notice statuses even if the stored notice flag is false", () => {
  for (const status of ["notice_period", "NOTICE_PERIOD"]) {
    assert.equal(exitStageState({ status, noticeApplicable: false }, "notice"), "In Progress");
    assert.equal(exitStageState({ status, noticeApplicable: false }, "acknowledged"), "Completed");
  }
});

test("Closed is upcoming during Settlement and completed after normal closure", () => {
  assert.equal(
    exitStageState({ status: "settlement", noticeApplicable: true }, "closed"),
    "Upcoming",
  );
  assert.equal(exitStageState({ status: "closed", noticeApplicable: true }, "closed"), "Completed");
});

test("bypass displays completed and skipped stages separately", () => {
  const exitCase = {
    status: "closed",
    noticeApplicable: true,
    bypassedStages: ["clearance", "settlement"],
  } as const;
  const data = { ...exitCase, bypassedStages: [...exitCase.bypassedStages] };
  assert.equal(exitStageState(data, "notice"), "Completed");
  assert.equal(exitStageState(data, "clearance"), "Skipped");
  assert.equal(exitStageState(data, "settlement"), "Skipped");
  assert.equal(exitStageState(data, "closed"), "Completed");
  assert.equal(exitStageState({ ...data, noticeApplicable: false }, "notice"), "Not Applicable");
});
