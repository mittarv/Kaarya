import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldClearTrackerEmployee, type TrackerRosterState } from "./tracker-selection";

const employee = { id: "member-1", canViewLeave: true };
const decide = (roster: TrackerRosterState<typeof employee>) =>
  shouldClearTrackerEmployee({
    roster,
    selectedId: "member-1",
    getId: (row) => row.id,
    destinationAllows: (row) => row.canViewLeave,
  });

test("preserves employee selection while a roster is loading, failed, or incomplete", () => {
  assert.equal(decide({ status: "loading" }), false);
  assert.equal(decide({ status: "error" }), false);
  assert.equal(decide({ status: "incomplete" }), false);
});

test("clears only when a complete roster authoritatively denies destination eligibility", () => {
  assert.equal(decide({ status: "ready", employees: [employee] }), false);
  assert.equal(
    decide({ status: "ready", employees: [{ ...employee, canViewLeave: false }] }),
    true,
  );
  assert.equal(decide({ status: "ready", employees: [] }), true);
});
