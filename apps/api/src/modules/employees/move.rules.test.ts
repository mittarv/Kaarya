import { describe, expect, it } from "vitest";
import { copyableCustomFields, dayBefore, moveDateProblem, splitLeave } from "./move.rules.js";

describe("dayBefore", () => {
  it("crosses months and leap days", () => {
    expect(dayBefore("2026-06-01")).toBe("2026-05-31");
    expect(dayBefore("2028-03-01")).toBe("2028-02-29");
  });
});

describe("splitLeave", () => {
  const leave = (startDate: string, endDate: string, half: [string?, string?] = []) => ({
    startDate,
    endDate,
    startHalfDay: half[0] ?? null,
    endHalfDay: half[1] ?? null,
  });

  it("leaves earlier leave alone", () => {
    expect(splitLeave(leave("2026-05-28", "2026-05-31"), "2026-06-01")).toBeNull();
  });

  it("moves later leave whole, half days included", () => {
    expect(splitLeave(leave("2026-06-01", "2026-06-02", ["pm", "am"]), "2026-06-01")).toEqual({
      stays: null,
      moves: leave("2026-06-01", "2026-06-02", ["pm", "am"]),
    });
  });

  it("splits leave across the date and keeps each half day on its own side", () => {
    expect(splitLeave(leave("2026-05-29", "2026-06-02", ["pm", "am"]), "2026-06-01")).toEqual({
      stays: leave("2026-05-29", "2026-05-31", ["pm"]),
      moves: leave("2026-06-01", "2026-06-02", [undefined, "am"]),
    });
  });
});

describe("moveDateProblem", () => {
  const base = {
    effectiveOn: "2026-06-01",
    today: "2026-06-10",
    stintStart: "2024-01-01",
    lastDayInDestination: null,
  };
  it("accepts a day after the first day, up to today", () => {
    expect(moveDateProblem(base)).toBeNull();
    expect(moveDateProblem({ ...base, effectiveOn: "2026-06-10" })).toBeNull();
    expect(moveDateProblem({ ...base, effectiveOn: "2024-01-02" })).toBeNull();
  });
  it("refuses the future, the first day here, and days before leaving the new entity", () => {
    expect(moveDateProblem({ ...base, effectiveOn: "2026-06-11" })).toMatch(/future/);
    expect(moveDateProblem({ ...base, effectiveOn: "2024-01-01" })).toMatch(/after/);
    expect(moveDateProblem({ ...base, lastDayInDestination: "2026-06-01" })).toMatch(/after/);
    expect(moveDateProblem({ ...base, lastDayInDestination: "2026-05-31" })).toBeNull();
  });
});

describe("copyableCustomFields", () => {
  const field = (id: string, label: string, fieldType = "text", options: unknown = null) => ({
    id,
    label,
    fieldType,
    options: options as never,
  });
  it("copies by name, and skips a value the new entity would not accept", () => {
    expect(
      copyableCustomFields(
        [
          { value: "M", definition: field("a1", "T-shirt size") },
          { value: "Blue", definition: field("a2", "Team") },
          { value: "x", definition: field("a3", "Only here") },
        ],
        [field("b1", "t-shirt  size"), field("b2", "Team", "dropdown", ["Red"])],
      ),
    ).toEqual([{ definitionId: "b1", value: "M" }]);
  });
});
