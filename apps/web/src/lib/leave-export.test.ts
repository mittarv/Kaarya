import assert from "node:assert/strict";
import { test } from "node:test";
import {
  filterAndSortLeaveExportRows,
  leaveExportActionAvailable,
  leaveExportEligibleRows,
  leaveExportListParams,
  leaveExportRowsMatch,
} from "./leave-export";
import type { LeaveRequest } from "./types";

const row = (id: string, args: Partial<LeaveRequest> = {}) =>
  ({
    id,
    membershipId: `member-${id}`,
    status: "pending",
    leaveTypeId: "type-1",
    dayCount: "1",
    startDate: "2026-12-10",
    createdAt: "2026-12-01",
    clientExportable: true,
    membership: { name: `Employee ${id}`, employeeNumber: id, departmentId: "dept-1" },
    leaveType: { name: "Annual" },
    ...args,
  }) as LeaveRequest;

test("exports only rows with an explicit true annotation", () => {
  assert.deepEqual(
    leaveExportEligibleRows([
      row("eligible"),
      row("denied", { clientExportable: false }),
      row("missing", { clientExportable: undefined }),
    ]).map((item) => item.id),
    ["eligible"],
  );
});

test("the export filter preserves search, department, type, status, and ordering", () => {
  const rows = [
    row("b", { membership: { name: "Bea", employeeNumber: "B", departmentId: "dept-1" } }),
    row("a", { membership: { name: "Ada", employeeNumber: "A", departmentId: "dept-1" } }),
    row("other-dept", {
      membership: { name: "Ada B", employeeNumber: "AB", departmentId: "dept-2" },
    }),
    row("other-status", { status: "approved" }),
  ];
  const filtered = filterAndSortLeaveExportRows(rows, {
    query: "ada",
    departmentId: "dept-1",
    leaveTypeId: "type-1",
    status: "pending",
    sortColumn: "employee",
    sortDir: "asc",
  });
  assert.deepEqual(
    filtered.map((item) => item.id),
    ["a"],
  );
});

test("export requests preserve the selected member and existing server filters", () => {
  assert.equal(
    leaveExportListParams({
      limit: 1000,
      membershipId: "member-1",
      from: "2026-12-01",
      to: "2026-12-31",
      status: "pending",
      leaveTypeId: "type 1",
    }).toString(),
    "limit=1000&membershipId=member-1&from=2026-12-01&to=2026-12-31&status=pending&leaveTypeId=type+1",
  );
});

test("empty eligibility and changed datasets are detected before download", () => {
  assert.deepEqual(leaveExportEligibleRows([row("no", { clientExportable: false })]), []);
  assert.equal(leaveExportRowsMatch([row("a")], [row("a")]), true);
  assert.equal(leaveExportRowsMatch([row("a")], [row("b")]), false);
});

test("Leave export action is available only with verified eligible rows and valid context", () => {
  const eligible = [row("eligible", { clientExportable: true })];
  const available = { canExport: true, loading: false, rangeValid: true };
  assert.equal(leaveExportActionAvailable([], available), false);
  assert.equal(
    leaveExportActionAvailable(
      leaveExportEligibleRows([row("ineligible", { clientExportable: false })]),
      available,
    ),
    false,
  );
  assert.equal(
    leaveExportActionAvailable(
      leaveExportEligibleRows([row("missing", { clientExportable: undefined })]),
      available,
    ),
    false,
  );
  assert.equal(leaveExportActionAvailable(eligible, available), true);
  assert.equal(leaveExportActionAvailable(eligible, { ...available, canExport: false }), false);
  assert.equal(leaveExportActionAvailable(eligible, { ...available, loading: true }), false);
  assert.equal(leaveExportActionAvailable(eligible, { ...available, rangeValid: false }), false);
});
