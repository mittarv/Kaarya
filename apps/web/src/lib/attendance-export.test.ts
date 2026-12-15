import assert from "node:assert/strict";
import { test } from "node:test";
import { attendanceExportContextIsCurrent, attendanceExportParams } from "./attendance-export";

test("attendance export keeps existing date filters and scopes individual exports", () => {
  assert.equal(
    attendanceExportParams({ from: "2026-12-01", to: "2026-12-31" }, "member 1").toString(),
    "from=2026-12-01&to=2026-12-31&membershipId=member+1",
  );
});

test("All Employees export omits membershipId and preserves an unbounded date range", () => {
  assert.equal(attendanceExportParams({ from: "2026-12-01" }).toString(), "from=2026-12-01");
  assert.equal(attendanceExportParams({}).toString(), "");
});

test("an export response is discarded after selection or context changes", () => {
  assert.equal(attendanceExportContextIsCurrent("org|member-a", "org|member-a", true), true);
  assert.equal(attendanceExportContextIsCurrent("org|member-a", "org|member-b", true), false);
  assert.equal(attendanceExportContextIsCurrent("org|member-a", "org|member-a", false), false);
});
