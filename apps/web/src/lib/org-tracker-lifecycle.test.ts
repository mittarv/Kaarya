import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canAdjustLeaveBalance,
  canRecordLeaveAction,
  isAuthorizedModalOpen,
  shouldReportAttendanceUploadResult,
} from "./org-tracker-lifecycle";

test("Record Leave remains authorized through either supported permission", () => {
  assert.equal(canRecordLeaveAction(["leave.edit"], true), true);
  assert.equal(canRecordLeaveAction(["leave.approve"], true), true);
  assert.equal(canRecordLeaveAction(["leave.view"], true), false);
  assert.equal(canRecordLeaveAction(["leave.edit"], false), false);
});

test("Adjust Leave Balance closes when adjustment permission or module access is revoked", () => {
  assert.equal(canAdjustLeaveBalance(["leave.adjust"], true), true);
  assert.equal(canAdjustLeaveBalance(["leave.view"], true), false);
  assert.equal(canAdjustLeaveBalance(["leave.adjust"], false), false);
  assert.equal(isAuthorizedModalOpen(true, false), false);
  assert.equal(isAuthorizedModalOpen(true, true), true);
});

test("upload completion feedback follows the originating organization, not modal session", () => {
  assert.equal(shouldReportAttendanceUploadResult("org-a", "org-a"), true);
  assert.equal(shouldReportAttendanceUploadResult("org-a", "org-b"), false);
});
