import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  claimableWindow,
  filterCompOffRequests,
  formatCompOffDays,
  workedTimeLabel,
} from "./comp-off";
import type { CompOffRequest } from "./types";

const row = (overrides: Partial<CompOffRequest>): CompOffRequest => ({
  id: "r1",
  membershipId: "m1",
  leaveTypeId: "t1",
  leaveTypeName: "Comp Off",
  workDate: "2026-10-04",
  dayPortion: "full",
  amount: "1.00",
  reason: "Release weekend",
  status: "pending",
  reviewedAt: null,
  reviewedByName: null,
  decisionNote: null,
  cancelledAt: null,
  createdAt: "2026-10-05T10:00:00.000Z",
  proof: null,
  membership: {
    id: "m1",
    employeeNumber: "EMP-7",
    name: "Asha Rao",
    avatarUrl: null,
    departmentName: "Engineering",
    designationName: null,
  },
  credit: null,
  attendance: null,
  ...overrides,
});

describe("claimableWindow", () => {
  it("allows today back to the validity limit", () => {
    assert.deepEqual(claimableWindow("2026-10-08", 90), { min: "2026-07-10", max: "2026-10-08" });
  });

  it("crosses year boundaries", () => {
    assert.deepEqual(claimableWindow("2027-01-05", 10), { min: "2026-12-26", max: "2027-01-05" });
  });
});

describe("formatCompOffDays", () => {
  it("drops trailing zeros and pluralises", () => {
    assert.equal(formatCompOffDays("1.00"), "1 day");
    assert.equal(formatCompOffDays("0.50"), "0.5 days");
    assert.equal(formatCompOffDays("2.50"), "2.5 days");
    assert.equal(formatCompOffDays(null), "0 days");
  });
});

describe("workedTimeLabel", () => {
  it("reads hours and minutes", () => {
    assert.equal(workedTimeLabel(0), "No hours logged");
    assert.equal(workedTimeLabel(45), "45m worked");
    assert.equal(workedTimeLabel(480), "8h worked");
    assert.equal(workedTimeLabel(455), "7h 35m worked");
  });
});

describe("filterCompOffRequests", () => {
  const rows = [
    row({ id: "a" }),
    row({
      id: "b",
      status: "approved",
      credit: { amount: "1.00", used: "1.00", expiresOn: "2027-01-02", state: "used" },
      membership: {
        id: "m2",
        employeeNumber: "EMP-9",
        name: "Ravi Kumar",
        avatarUrl: null,
        departmentName: "Support",
        designationName: null,
      },
    }),
  ];

  it("matches name, employee number, department and reason", () => {
    const ids = (query: string) =>
      filterCompOffRequests(rows, { query, status: "", state: "" }).map((r) => r.id);
    assert.deepEqual(ids("ravi"), ["b"]);
    assert.deepEqual(ids("emp-7"), ["a"]);
    assert.deepEqual(ids("support"), ["b"]);
    assert.deepEqual(ids("release"), ["a", "b"]);
  });

  it("filters by approval status and comp-off state", () => {
    assert.deepEqual(
      filterCompOffRequests(rows, { query: "", status: "approved", state: "" }).map((r) => r.id),
      ["b"],
    );
    assert.deepEqual(
      filterCompOffRequests(rows, { query: "", status: "", state: "active" }).map((r) => r.id),
      [],
    );
  });
});
