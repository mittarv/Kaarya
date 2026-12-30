import { describe, expect, it } from "vitest";
import {
  copyableCustomFields,
  dayBefore,
  instalmentsAfterMove,
  blocksNow,
  moveDateProblem,
  splitLeave,
} from "./move.rules.js";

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
    stintStart: "2024-01-01",
    lastDayInDestination: null,
  };
  it("accepts a day after the first day, future ones included", () => {
    expect(moveDateProblem(base)).toBeNull();
    expect(moveDateProblem({ ...base, effectiveOn: "2099-01-01" })).toBeNull();
    expect(moveDateProblem({ ...base, effectiveOn: "2024-01-02" })).toBeNull();
  });
  it("refuses the first day here and days before leaving the new entity", () => {
    expect(moveDateProblem({ ...base, effectiveOn: "2024-01-01" })).toMatch(/after/);
    expect(moveDateProblem({ ...base, lastDayInDestination: "2026-06-01" })).toMatch(/after/);
    expect(moveDateProblem({ ...base, lastDayInDestination: "2026-05-31" })).toBeNull();
  });
});

describe("blocksNow", () => {
  it("lets work be finished before a future move, but not what waiting cannot fix", () => {
    expect(blocksNow({ id: "pending_leave" }, false)).toBe(true);
    expect(blocksNow({ id: "pending_leave" }, true)).toBe(false);
    expect(blocksNow({ id: "already_in_entity" }, true)).toBe(true);
  });
});

describe("instalmentsAfterMove", () => {
  const plan = { totalMonths: 6, startsFrom: "2026-04" };
  it.each([
    [
      "the last month is already on a payslip",
      2,
      "2026-05",
      { totalMonths: 4, startsFrom: "2026-06" },
    ],
    ["the last month has no payslip yet", 1, "2026-04", { totalMonths: 4, startsFrom: "2026-06" }],
    ["one instalment was left out", 1, "2026-05", { totalMonths: 5, startsFrom: "2026-06" }],
    ["the old entity takes the last one", 5, "2026-04", null],
    ["everything is taken", 6, "2026-05", null],
  ])("when %s", (_, taken, lastPayslipMonth, left) => {
    expect(instalmentsAfterMove(plan, { taken, lastPayslipMonth, lastMonth: "2026-05" })).toEqual(
      left,
    );
  });
  it("keeps a later start, and crosses the year", () => {
    expect(
      instalmentsAfterMove(
        { totalMonths: 3, startsFrom: "2027-02" },
        { taken: 0, lastPayslipMonth: "2026-12", lastMonth: "2026-12" },
      ),
    ).toEqual({ totalMonths: 3, startsFrom: "2027-02" });
    expect(
      instalmentsAfterMove(plan, { taken: 2, lastPayslipMonth: null, lastMonth: "2026-12" }),
    ).toEqual({ totalMonths: 3, startsFrom: "2027-01" });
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
