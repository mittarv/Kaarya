import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attendanceCardValue,
  attendanceHistoryQueryContextKey,
  attendanceStatusCounts,
  attendanceSummaryPage,
} from "./attendance-status-cards.js";
import type { AttendanceRecord } from "./types.js";

const record = (status: string, checkIn: string | null = "2026-12-15T09:00:00.000Z") =>
  ({ status, checkIn }) as AttendanceRecord;

test("status cards retain page summary and use only the matching current filtered total", () => {
  const summary = attendanceStatusCounts([
    record("present"),
    record("present"),
    record("half_day"),
    record("on_leave"),
    record("absent", null),
  ]);
  assert.deepEqual(summary, { present: 2, half_day: 1, on_leave: 1, not_checked_in: 1 });
  assert.equal(attendanceCardValue(false, "half_day", summary, null, "half_day-query"), 1);
  assert.equal(attendanceCardValue(false, "half_day", null, null, "half-day-query"), null);
  assert.equal(
    attendanceCardValue(
      true,
      "present",
      summary,
      { queryKey: "present-query", total: 37 },
      "present-query",
    ),
    37,
  );
  assert.equal(
    attendanceCardValue(
      true,
      "present",
      summary,
      { queryKey: "old-query", total: 37 },
      "present-query",
    ),
    null,
  );
  assert.equal(
    attendanceCardValue(
      true,
      "on_leave",
      summary,
      { queryKey: "on-leave-query", total: 0 },
      "on-leave-query",
    ),
    0,
  );
});

test("history context identity covers server filters and ignores page-only changes", () => {
  const first = new URLSearchParams("page=1&perPage=25&status=present&departmentId=d1");
  const nextPage = new URLSearchParams("page=2&perPage=25&status=present&departmentId=d1");
  const changedStatus = new URLSearchParams("page=1&perPage=25&status=half_day&departmentId=d1");
  assert.equal(
    attendanceHistoryQueryContextKey("org-a|leave-enabled", 8, 2, first),
    attendanceHistoryQueryContextKey("org-a|leave-enabled", 8, 2, nextPage),
  );
  assert.notEqual(
    attendanceHistoryQueryContextKey("org-a|leave-enabled", 8, 2, first),
    attendanceHistoryQueryContextKey("org-a|leave-enabled", 8, 2, changedStatus),
  );
  assert.notEqual(
    attendanceHistoryQueryContextKey("org-a|leave-enabled", 8, 2, first),
    attendanceHistoryQueryContextKey("org-b|leave-enabled", 8, 2, first),
  );
});

test("summary page follows the effective history page after context changes", () => {
  assert.equal(attendanceSummaryPage(true, 3), 1);
  assert.equal(attendanceSummaryPage(false, 3), 3);
});
