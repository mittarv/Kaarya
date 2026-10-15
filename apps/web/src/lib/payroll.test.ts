import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  actionsForSelection,
  formatDays,
  formatMoney,
  monthHasEnded,
  openPayrollMonths,
} from "./payroll";

describe("actionsForSelection", () => {
  it("offers only actions every selected payslip can take", () => {
    assert.deepEqual(actionsForSelection(["draft"]), ["finalize", "skip"]);
    assert.deepEqual(actionsForSelection(["finalized"]), ["reopen", "skip", "publish"]);
    assert.deepEqual(actionsForSelection(["draft", "finalized"]), ["skip"]);
    assert.deepEqual(actionsForSelection(["skipped"]), ["restore"]);
    assert.deepEqual(actionsForSelection(["published"]), []);
    assert.deepEqual(actionsForSelection([]), []);
  });
});

describe("openPayrollMonths", () => {
  it("lists the current month first and skips months that already have a payroll", () => {
    const months = openPayrollMonths("2026-01-20", [{ year: 2025, month: 12 }], 4);
    assert.deepEqual(
      months.map((m) => m.label),
      ["January 2026", "November 2025", "October 2025"],
    );
  });
});

describe("formatting", () => {
  it("formats rupees with Indian grouping and days with halves", () => {
    assert.equal(formatMoney(123456.5, "INR"), "₹1,23,456.50");
    assert.equal(formatDays(28.5), "28.5");
    assert.equal(formatDays(30), "30");
  });
});

describe("monthHasEnded", () => {
  it("allows locking only once the month is over", () => {
    assert.equal(monthHasEnded(2026, 10, "2026-10-31"), false);
    assert.equal(monthHasEnded(2026, 10, "2026-11-01"), true);
    assert.equal(monthHasEnded(2026, 9, ""), false);
  });
});
