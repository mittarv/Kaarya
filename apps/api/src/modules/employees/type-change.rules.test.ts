import { describe, expect, it } from "vitest";
import { changeDateProblem, leaveAfterChange, replacesType } from "./type-change.rules.js";

describe("leave after an employee type change", () => {
  const base = {
    treatment: "carry" as const,
    balance: 7,
    oldDays: 12,
    newDays: 24,
    bookedFrom: 0,
    carryForward: true,
    maxCarryForward: null,
  };

  it("keeps the balance on carry and starts again on reset", () => {
    expect(leaveAfterChange(base)).toBe(7);
    expect(leaveAfterChange({ ...base, balance: -2 })).toBe(-2);
    expect(leaveAfterChange({ ...base, treatment: "reset" })).toBe(24);
  });

  it("follows the leave type's own carry over rules", () => {
    expect(leaveAfterChange({ ...base, carryForward: false })).toBe(24);
    expect(leaveAfterChange({ ...base, maxCarryForward: 4 })).toBe(4);
  });

  it("starts a type that is new to them at its yearly days", () => {
    expect(leaveAfterChange({ ...base, oldDays: null, balance: 0 })).toBe(24);
  });

  it("still takes off leave booked from the date on", () => {
    expect(leaveAfterChange({ ...base, treatment: "reset", bookedFrom: 2 })).toBe(22);
    expect(leaveAfterChange({ ...base, maxCarryForward: 4, bookedFrom: 2 })).toBe(2);
  });
});

describe("editing the type in a form", () => {
  it("allows setting an empty one or sending the same one, and nothing else", () => {
    expect(replacesType(null, "Intern")).toBe(false);
    expect(replacesType("Employee", "Intern")).toBe(false);
    expect(replacesType("Intern", undefined)).toBe(false);
    expect(replacesType("Intern", "Intern")).toBe(false);
    expect(replacesType("Intern", "Full-Time")).toBe(true);
    expect(replacesType("Intern", null)).toBe(true);
  });
});

describe("start date of an employee type change", () => {
  const base = {
    effectiveOn: "2026-12-20",
    today: "2026-12-29",
    firstDayHere: "2024-01-10",
    leaveYearStart: "2026-01-10",
    lastSettledDay: null,
    lastChangeOn: null,
  };

  it("allows today, a later day, a past day of this leave year, and the first day", () => {
    for (const effectiveOn of ["2026-12-20", "2026-12-29", "2027-02-01", "2026-01-10"]) {
      expect(changeDateProblem({ ...base, effectiveOn })).toBeNull();
    }
    const newcomer = { ...base, firstDayHere: "2026-12-20", leaveYearStart: "2026-12-20" };
    expect(changeDateProblem(newcomer)).toBeNull();
  });

  it("names the earliest day it can start", () => {
    expect(changeDateProblem({ ...base, firstDayHere: "2026-12-21" })).toMatch(/21 Dec 2026/);
    expect(changeDateProblem({ ...base, effectiveOn: "2026-01-09" })).toMatch(/10 Jan 2026/);
    expect(changeDateProblem({ ...base, lastSettledDay: "2026-12-31" })).toMatch(/1 Jan 2027/);
    expect(changeDateProblem({ ...base, lastSettledDay: "2026-12-20" })).toMatch(/21 Dec 2026/);
    expect(changeDateProblem({ ...base, lastChangeOn: "2026-12-20" })).toMatch(/21 Dec 2026/);
  });
});
