import { describe, expect, it } from "vitest";
import { alertMonths, anniversariesInMonth } from "./anniversaries.js";

const person = (membershipId: string, name: string, joinedOn: string | null) => ({
  membershipId,
  name,
  joinedOn: joinedOn ? new Date(`${joinedOn}T00:00:00Z`) : null,
});

describe("alertMonths", () => {
  it("defaults to 12 months when nothing is set", () => {
    expect(alertMonths(null)).toEqual([12]);
  });

  it("keeps whole months in order and drops anything else", () => {
    expect(alertMonths([24, 12, 12, "x", 0, 2.5, 14])).toEqual([12, 14, 24]);
  });

  it("keeps an empty list, which turns alerts off", () => {
    expect(alertMonths([])).toEqual([]);
  });
});

describe("anniversariesInMonth", () => {
  const people = [
    person("m1", "Asha Rao", "2025-11-23"),
    person("m2", "Ravi Kumar", "2025-09-05"),
    person("m3", "New Joiner", "2026-10-01"),
    person("m4", "No Date", null),
  ];

  it("lists people whose service reaches a listed month in the run's month", () => {
    expect(anniversariesInMonth(people, [12, 14], 2026, 11)).toEqual([
      { membershipId: "m2", name: "Ravi Kumar", months: 14, on: "2026-11-05" },
      { membershipId: "m1", name: "Asha Rao", months: 12, on: "2026-11-23" },
    ]);
  });

  it("lists nobody when no listed month is reached", () => {
    expect(anniversariesInMonth(people, [12], 2026, 12)).toEqual([]);
  });

  it("moves a day the month does not have to its last day", () => {
    expect(
      anniversariesInMonth([person("m5", "Late Joiner", "2025-01-31")], [13], 2026, 2),
    ).toEqual([{ membershipId: "m5", name: "Late Joiner", months: 13, on: "2026-02-28" }]);
  });
});
