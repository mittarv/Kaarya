import { describe, expect, it } from "vitest";
import { planCompensationRevision } from "./compensation-review.js";
import { addDays } from "./payroll.helpers.js";

const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe("scheduled compensation lifecycle plan", () => {
  it("bounds current effectiveTo to day before scheduled D", () => {
    const plan = planCompensationRevision(
      [{ id: "current", status: "current", effectiveFrom: day("2026-01-01") }],
      day("2026-12-01"),
      day("2026-09-16"),
    );
    expect(plan.ok).toBe(true);
    if (!plan.ok) return;
    expect(plan.boundPreviousEffectiveTo).toEqual(addDays(day("2026-12-01"), -1));
  });
});
