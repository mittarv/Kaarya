import { describe, expect, it } from "vitest";
import { dueDateAfterPeriod, generateFilingPeriods } from "./filing-periods.js";

describe("filing-periods", () => {
  it("puts monthly due date in the following month", () => {
    const periodEnd = new Date(Date.UTC(2026, 2, 31)); // Mar 31
    expect(dueDateAfterPeriod(periodEnd, "7").toISOString().slice(0, 10)).toBe("2026-04-07");
  });

  it("generates monthly periods with due dates", () => {
    const periods = generateFilingPeriods({
      frequency: "monthly",
      dueDay: "7",
      from: new Date(Date.UTC(2026, 2, 15)),
      count: 2,
    });
    expect(periods).toHaveLength(2);
    expect(periods[0]!.periodStart.toISOString().slice(0, 10)).toBe("2026-03-01");
    expect(periods[0]!.periodEnd.toISOString().slice(0, 10)).toBe("2026-03-31");
    expect(periods[0]!.dueDate.toISOString().slice(0, 10)).toBe("2026-04-07");
    expect(periods[1]!.periodStart.toISOString().slice(0, 10)).toBe("2026-04-01");
  });

  it("generates quarterly periods from quarter start", () => {
    const periods = generateFilingPeriods({
      frequency: "quarterly",
      dueDay: "15",
      from: new Date(Date.UTC(2026, 1, 10)), // Feb → Q1
      count: 1,
    });
    expect(periods[0]!.periodStart.toISOString().slice(0, 10)).toBe("2026-01-01");
    expect(periods[0]!.periodEnd.toISOString().slice(0, 10)).toBe("2026-03-31");
    expect(periods[0]!.dueDate.toISOString().slice(0, 10)).toBe("2026-04-15");
  });

  it("supports last due day", () => {
    const periodEnd = new Date(Date.UTC(2026, 0, 31));
    expect(dueDateAfterPeriod(periodEnd, "last").toISOString().slice(0, 10)).toBe("2026-02-28");
  });
});
