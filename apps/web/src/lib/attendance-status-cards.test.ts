import assert from "node:assert/strict";
import { test } from "node:test";
import { attendanceSummaryQueryKey } from "./attendance-status-cards.js";

const filters = {
  membershipId: "member-1",
  from: "2026-12-01",
  to: "2026-12-15",
  departmentId: "department-1",
  shiftTypeId: "shift-1",
  search: "Ada",
};

test("switching status cards or history pages reuses the same summary scope", () => {
  const present = { ...filters, status: "present", page: 2 };
  const halfDay = { ...filters, status: "half_day", page: 1 };
  assert.equal(
    attendanceSummaryQueryKey("org-a", 8, 2, present),
    attendanceSummaryQueryKey("org-a", 8, 2, halfDay),
  );
});

test("refreshes and changes to tenant, employee, dates, or other filters invalidate the summary", () => {
  const original = attendanceSummaryQueryKey("org-a", 8, 2, filters);
  assert.notEqual(attendanceSummaryQueryKey("org-b", 8, 2, filters), original);
  assert.notEqual(attendanceSummaryQueryKey("org-a", 9, 2, filters), original);
  assert.notEqual(attendanceSummaryQueryKey("org-a", 8, 3, filters), original);
  for (const [filter, value] of Object.entries(filters)) {
    assert.notEqual(
      attendanceSummaryQueryKey("org-a", 8, 2, { ...filters, [filter]: value + "-changed" }),
      original,
    );
  }
});
