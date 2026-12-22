import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  approvedLeaveDays,
  historyMonths,
  latestExitCase,
  monthRange,
  tenureLabel,
} from "./offboarded-history";

describe("offboarded history", () => {
  it("measures tenure from joining to last working day", () => {
    assert.equal(tenureLabel("2023-03-12", "2026-11-30"), "3y 8m");
    assert.equal(tenureLabel("2026-01-15", "2026-03-14"), "1m");
    assert.equal(tenureLabel("2024-02-01", "2026-02-01"), "2y");
    assert.equal(tenureLabel(null, "2026-02-01"), null);
    assert.equal(tenureLabel("2026-02-01", "2025-02-01"), null);
  });

  it("counts only approved leave days, including half days", () => {
    assert.equal(
      approvedLeaveDays([
        { status: "approved", dayCount: "2" },
        { status: "approved", dayCount: "0.5" },
        { status: "rejected", dayCount: "3" },
        { status: "cancelled", dayCount: "1" },
      ]),
      2.5,
    );
  });

  it("lists months newest first across a year boundary", () => {
    assert.deepEqual(historyMonths("2025-11-20", "2026-02-03"), [
      "2026-02",
      "2026-01",
      "2025-12",
      "2025-11",
    ]);
    assert.deepEqual(historyMonths("2025-11-20", null), []);
  });

  it("gives a month's first and last day", () => {
    assert.deepEqual(monthRange("2024-02"), { from: "2024-02-01", to: "2024-02-29" });
    assert.deepEqual(monthRange("2026-11"), { from: "2026-11-01", to: "2026-11-30" });
  });

  it("picks the closed exit case over a newer open one", () => {
    const picked = latestExitCase([
      { id: "a", status: "closed", closedAt: "2025-01-10T00:00:00Z", createdAt: "2024-12-01" },
      { id: "b", status: "closed", closedAt: "2026-11-30T00:00:00Z", createdAt: "2026-10-01" },
      { id: "c", status: "draft", closedAt: null, createdAt: "2026-12-01T00:00:00Z" },
    ] as const);
    assert.equal(picked?.id, "b");
    assert.equal(latestExitCase([]), null);
  });
});
