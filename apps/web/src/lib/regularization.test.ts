import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { proposedInstant, regularizationDateBounds } from "./regularization";

describe("regularizationDateBounds", () => {
  it("allows the last seven days including today", () => {
    assert.deepEqual(regularizationDateBounds("2026-10-06"), {
      min: "2026-09-30",
      max: "2026-10-06",
    });
  });

  it("crosses month and year boundaries", () => {
    assert.deepEqual(regularizationDateBounds("2026-01-03"), {
      min: "2025-12-28",
      max: "2026-01-03",
    });
  });
});

describe("proposedInstant", () => {
  it("returns null until both a day and a time are picked", () => {
    assert.equal(proposedInstant("", "09:30"), null);
    assert.equal(proposedInstant("2026-10-06", ""), null);
  });

  it("builds an ISO instant on the picked day", () => {
    const iso = proposedInstant("2026-10-06", "09:30");
    assert.ok(iso);
    assert.equal(new Date(iso).getTime(), new Date("2026-10-06T09:30").getTime());
  });
});
