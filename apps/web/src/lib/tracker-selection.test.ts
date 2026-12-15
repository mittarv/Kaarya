import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mergeTrackerEmployeePages,
  isAuthoritativeTrackerEmployeeUnavailable,
  isTrackerEmployeeValidatedForContext,
  moveActiveTrackerOption,
  shouldClearTrackerEmployee,
  trackerEmployeeClickIsOutside,
  trackerEmployeeAtOptionIndex,
  trackerEmployeeIsEligible,
  trackerEmployeeRosterUrl,
  type TrackerRosterState,
  visibleTrackerEmployeeOptions,
} from "./tracker-selection";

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

test("merges changing pages without duplicating membership options", () => {
  assert.deepEqual(
    mergeTrackerEmployeePages(
      [
        { membershipId: "a", name: "A" },
        { membershipId: "b", name: "B" },
      ],
      [
        { membershipId: "b", name: "Updated B" },
        { membershipId: "c", name: "C" },
      ],
    ),
    [
      { membershipId: "a", name: "A" },
      { membershipId: "b", name: "Updated B" },
      { membershipId: "c", name: "C" },
    ],
  );
});

test("builds server-search and page requests for the dedicated mutation rosters", () => {
  const request = new URL(
    trackerEmployeeRosterUrl("/api/org/tracker/record-leave-employees", "leave", {
      page: 2,
      perPage: 50,
      search: "Rae Manager",
    }),
    "http://local.test",
  );
  assert.equal(request.pathname, "/api/org/tracker/record-leave-employees");
  assert.equal(request.searchParams.get("page"), "2");
  assert.equal(request.searchParams.get("perPage"), "50");
  assert.equal(request.searchParams.get("search"), "Rae Manager");
  assert.equal(request.searchParams.has("tracker"), false);

  const selected = new URL(
    trackerEmployeeRosterUrl("/api/org/tracker/adjust-balance-employees", "leave", {
      membershipId: "member-1",
    }),
    "http://local.test",
  );
  assert.deepEqual([...selected.searchParams.entries()], [["membershipId", "member-1"]]);
});

test("checks selected employee capability independently for each tracker", () => {
  const member = { canViewAttendance: true, canViewLeave: false };
  assert.equal(trackerEmployeeIsEligible(member, "attendance"), true);
  assert.equal(trackerEmployeeIsEligible(member, "leave"), false);
});

test("clears selection only for the selected-member API's authoritative not-found response", () => {
  assert.equal(isAuthoritativeTrackerEmployeeUnavailable({ status: 404, code: "not_found" }), true);
  assert.equal(isAuthoritativeTrackerEmployeeUnavailable({ status: 404 }), false);
  assert.equal(
    isAuthoritativeTrackerEmployeeUnavailable({ status: 403, code: "forbidden" }),
    false,
  );
  assert.equal(
    isAuthoritativeTrackerEmployeeUnavailable({ status: 401, code: "unauthorized" }),
    false,
  );
  assert.equal(isAuthoritativeTrackerEmployeeUnavailable({ status: 500 }), false);
});

test("moves active employee options with wrapping arrow navigation", () => {
  assert.equal(moveActiveTrackerOption(null, 3, "next"), 0);
  assert.equal(moveActiveTrackerOption(0, 3, "previous"), 2);
  assert.equal(moveActiveTrackerOption(2, 3, "next"), 0);
  assert.equal(moveActiveTrackerOption(1, 0, "next"), null);
});

test("keyboard options match visible search results and never select a hidden employee", () => {
  const selected = { membershipId: "employee-a" };
  const results = [{ membershipId: "employee-b" }, { membershipId: "employee-c" }];
  const visible = visibleTrackerEmployeeOptions(results, selected, true);

  assert.deepEqual(visible, results);
  assert.equal(visible.length + 1, 3);
  assert.equal(trackerEmployeeAtOptionIndex(visible, 0), null);
  assert.equal(trackerEmployeeAtOptionIndex(visible, 1)?.membershipId, "employee-b");
  assert.equal(trackerEmployeeAtOptionIndex(visible, 2)?.membershipId, "employee-c");
  assert.equal(trackerEmployeeAtOptionIndex(visible, 3), null);
});

test("keeps the selected employee selectable when there is no active search", () => {
  const selected = { membershipId: "employee-a" };
  const results = [{ membershipId: "employee-b" }];
  const visible = visibleTrackerEmployeeOptions(results, selected, false);

  assert.deepEqual(visible, [selected, ...results]);
  assert.equal(trackerEmployeeAtOptionIndex(visible, 1)?.membershipId, "employee-a");
  assert.equal(trackerEmployeeAtOptionIndex(visible, 2)?.membershipId, "employee-b");
});

test("uses only server results for active and empty searches", () => {
  const selected = { membershipId: "employee-a" };
  assert.deepEqual(visibleTrackerEmployeeOptions([], selected, true), []);
  assert.deepEqual(visibleTrackerEmployeeOptions([], null, false), []);
});

test("cached selection capabilities are trusted only for the exact validated context", () => {
  assert.equal(isTrackerEmployeeValidatedForContext("org-a|attendance", "org-a|attendance"), true);
  assert.equal(isTrackerEmployeeValidatedForContext("org-a|attendance", "org-a|leave"), false);
  assert.equal(isTrackerEmployeeValidatedForContext(null, "org-a|attendance"), false);
});

test("outside-click detection respects the selector boundary", () => {
  const inside = {} as Node;
  const outside = {} as Node;
  const root = { contains: (target: Node) => target === inside };
  assert.equal(trackerEmployeeClickIsOutside(root, inside), false);
  assert.equal(trackerEmployeeClickIsOutside(root, outside), true);
  assert.equal(trackerEmployeeClickIsOutside(null, outside), true);
});
