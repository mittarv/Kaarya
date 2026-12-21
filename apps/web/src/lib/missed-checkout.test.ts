import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  missedCheckoutCheckIns,
  missedCheckoutDaysLeft,
  missedCheckoutFormError,
  missedCheckoutPunchLabel,
} from "./missed-checkout";

describe("missedCheckoutFormError", () => {
  it("asks for the time first when nothing was entered", () => {
    assert.equal(
      missedCheckoutFormError({ checkOutTime: "", reason: "" }),
      "Enter your actual check-out time.",
    );
  });

  it("asks for a reason when only the time was entered", () => {
    assert.equal(
      missedCheckoutFormError({ checkOutTime: "18:30", reason: "   " }),
      "Enter a reason for the missed check-out.",
    );
  });

  it("accepts a time and a reason", () => {
    assert.equal(missedCheckoutFormError({ checkOutTime: "18:30", reason: "Left early" }), null);
  });
});

describe("missedCheckoutCheckIns", () => {
  it("shows only the day's check-in when the open session is the first one", () => {
    assert.deepEqual(
      missedCheckoutCheckIns({ checkIn: "2026-10-05T03:30:00.000Z" }, "2026-10-05T03:30:00.000Z"),
      { dayCheckIn: "2026-10-05T03:30:00.000Z", openSessionStart: null },
    );
  });

  it("shows the first check-in and the open session's start when they differ", () => {
    assert.deepEqual(
      missedCheckoutCheckIns({ checkIn: "2026-10-05T03:30:00.000Z" }, "2026-10-05T08:00:00.000Z"),
      { dayCheckIn: "2026-10-05T03:30:00.000Z", openSessionStart: "2026-10-05T08:00:00.000Z" },
    );
  });

  it("falls back to the open session when the record has no day check-in", () => {
    assert.deepEqual(missedCheckoutCheckIns({ checkIn: null }, "2026-10-05T08:00:00.000Z"), {
      dayCheckIn: "2026-10-05T08:00:00.000Z",
      openSessionStart: null,
    });
  });
});

describe("missedCheckoutDaysLeft", () => {
  it("counts today as a day left", () => {
    assert.equal(missedCheckoutDaysLeft("2026-10-11", "2026-10-06"), 6);
    assert.equal(missedCheckoutDaysLeft("2026-10-11", "2026-10-11"), 1);
  });

  it("never goes below zero", () => {
    assert.equal(missedCheckoutDaysLeft("2026-10-11", "2026-10-13"), 0);
  });

  it("returns null when the server sent no fix-by day", () => {
    assert.equal(missedCheckoutDaysLeft(undefined, "2026-10-06"), null);
  });
});

describe("missedCheckoutPunchLabel", () => {
  it("names what happened to each device punch", () => {
    assert.equal(missedCheckoutPunchLabel("processed"), "Counted");
    assert.equal(missedCheckoutPunchLabel("ignored"), "Not counted");
    assert.equal(missedCheckoutPunchLabel("locked"), "Not counted");
    assert.equal(missedCheckoutPunchLabel("pending"), "Waiting");
  });
});
