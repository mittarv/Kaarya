import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DUPLICATE_SHIFT_CODE_MESSAGE,
  DUPLICATE_SHIFT_NAME_MESSAGE,
  DUPLICATE_SHIFT_TIMINGS_MESSAGE,
  formatShiftTime,
  hasDuplicateShiftTiming,
  IDENTICAL_SHIFT_TIMES_MESSAGE,
  validateShiftFormInput,
} from "./shift-time.ts";

describe("formatShiftTime", () => {
  it("formats morning and evening hours in 12-hour AM/PM format", () => {
    assert.equal(formatShiftTime("09:00"), "09:00 AM");
    assert.equal(formatShiftTime("18:00"), "06:00 PM");
  });

  it("handles midnight, noon, and overnight timings", () => {
    assert.equal(formatShiftTime("00:00"), "12:00 AM");
    assert.equal(formatShiftTime("00:30"), "12:30 AM");
    assert.equal(formatShiftTime("12:00"), "12:00 PM");
    assert.equal(formatShiftTime("12:45"), "12:45 PM");
    assert.equal(formatShiftTime("22:00"), "10:00 PM");
    assert.equal(formatShiftTime("06:00"), "06:00 AM");
  });
});

describe("hasDuplicateShiftTiming", () => {
  const existingShifts = [
    { id: "shift-1", startTime: "09:00", endTime: "18:00" },
    { id: "shift-2", startTime: "22:00", endTime: "06:00" },
  ];

  it("blocks creating a shift with identical start and end times", () => {
    assert.equal(hasDuplicateShiftTiming(existingShifts, "09:00", "18:00"), true);
    assert.equal(hasDuplicateShiftTiming(existingShifts, "22:00", "06:00"), true);
  });

  it("allows creating a shift when start or end time differs", () => {
    assert.equal(hasDuplicateShiftTiming(existingShifts, "09:00", "17:00"), false);
    assert.equal(hasDuplicateShiftTiming(existingShifts, "10:00", "18:00"), false);
    assert.equal(hasDuplicateShiftTiming(existingShifts, "08:00", "16:00"), false);
  });

  it("allows editing a shift without changing its timings", () => {
    assert.equal(hasDuplicateShiftTiming(existingShifts, "09:00", "18:00", "shift-1"), false);
  });

  it("blocks editing a shift to match another existing shift's timings", () => {
    assert.equal(hasDuplicateShiftTiming(existingShifts, "22:00", "06:00", "shift-1"), true);
  });
});

describe("validateShiftFormInput", () => {
  const existingShifts = [
    { id: "shift-1", name: "Morning", code: "M", startTime: "09:00", endTime: "18:00" },
    { id: "shift-2", name: "Night", code: "N1", startTime: "22:00", endTime: "06:00" },
  ];

  it("blocks identical start and end times on create and edit", () => {
    assert.equal(
      validateShiftFormInput(existingShifts, {
        name: "Zero",
        code: "Z1",
        startTime: "09:00",
        endTime: "09:00",
      }),
      IDENTICAL_SHIFT_TIMES_MESSAGE,
    );
    assert.equal(
      validateShiftFormInput(
        existingShifts,
        { name: "Morning", code: "M", startTime: "10:00", endTime: "10:00" },
        "shift-1",
      ),
      IDENTICAL_SHIFT_TIMES_MESSAGE,
    );
  });

  it("allows valid 12h-apart and overnight shifts", () => {
    assert.equal(
      validateShiftFormInput(existingShifts, {
        name: "Long Day",
        code: "LD",
        startTime: "09:00",
        endTime: "21:00",
      }),
      null,
    );
    assert.equal(
      validateShiftFormInput(existingShifts, {
        name: "Late Night",
        code: "LN",
        startTime: "23:00",
        endTime: "07:00",
      }),
      null,
    );
  });

  it("returns dedicated messages for duplicate name, code, and timings", () => {
    assert.equal(
      validateShiftFormInput(existingShifts, {
        name: "  morning ",
        code: "M2",
        startTime: "10:00",
        endTime: "19:00",
      }),
      DUPLICATE_SHIFT_NAME_MESSAGE,
    );
    assert.equal(
      validateShiftFormInput(existingShifts, {
        name: "Evening",
        code: " m ",
        startTime: "10:00",
        endTime: "19:00",
      }),
      DUPLICATE_SHIFT_CODE_MESSAGE,
    );
    assert.equal(
      validateShiftFormInput(existingShifts, {
        name: "Evening",
        code: "E1",
        startTime: "09:00",
        endTime: "18:00",
      }),
      DUPLICATE_SHIFT_TIMINGS_MESSAGE,
    );
  });

  it("excludes the shift being edited from duplicate checks", () => {
    assert.equal(
      validateShiftFormInput(
        existingShifts,
        { name: "Morning", code: "M", startTime: "09:00", endTime: "18:00" },
        "shift-1",
      ),
      null,
    );
    assert.equal(
      validateShiftFormInput(
        existingShifts,
        { name: "Night", code: "N1", startTime: "22:00", endTime: "06:00" },
        "shift-1",
      ),
      DUPLICATE_SHIFT_NAME_MESSAGE,
    );
  });
});
