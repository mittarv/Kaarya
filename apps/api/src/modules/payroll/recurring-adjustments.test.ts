import { describe, expect, it } from "vitest";
import { recurringLineDue, recurringProgress } from "./recurring-adjustments.js";

const laptop = {
  kind: "deduction" as const,
  amount: 2000,
  totalMonths: 6,
  startsFrom: "2026-12",
  stopped: false,
};

describe("recurringLineDue", () => {
  it("adds the first instalment in the month it starts", () => {
    expect(
      recurringLineDue(laptop, { period: "2026-12", used: 0, finalSettlement: false }),
    ).toEqual({ amount: 2000, instalment: 1, instalments: 1 });
  });

  it("adds the next instalment after earlier ones were paid", () => {
    expect(
      recurringLineDue(laptop, { period: "2027-02", used: 2, finalSettlement: false }),
    ).toEqual({ amount: 2000, instalment: 3, instalments: 1 });
  });

  it("adds nothing before the month it starts", () => {
    expect(recurringLineDue(laptop, { period: "2026-11", used: 0, finalSettlement: false })).toBe(
      null,
    );
  });

  it("adds nothing once every instalment is paid", () => {
    expect(recurringLineDue(laptop, { period: "2027-06", used: 6, finalSettlement: false })).toBe(
      null,
    );
  });

  it("adds nothing once the plan is stopped", () => {
    expect(
      recurringLineDue(
        { ...laptop, stopped: true },
        { period: "2027-01", used: 1, finalSettlement: false },
      ),
    ).toBe(null);
  });

  it("recovers every remaining deduction instalment in the final settlement", () => {
    expect(recurringLineDue(laptop, { period: "2027-02", used: 2, finalSettlement: true })).toEqual(
      { amount: 8000, instalment: 3, instalments: 4 },
    );
  });

  it("pays only this month's earning instalment in the final settlement", () => {
    expect(
      recurringLineDue(
        { ...laptop, kind: "earning" },
        { period: "2027-02", used: 2, finalSettlement: true },
      ),
    ).toEqual({ amount: 2000, instalment: 3, instalments: 1 });
  });
});

describe("recurringProgress", () => {
  it("names one instalment", () => {
    expect(recurringProgress({ instalment: 2, instalments: 1, totalMonths: 6 })).toBe("2 of 6");
  });

  it("names a range recovered together", () => {
    expect(recurringProgress({ instalment: 3, instalments: 4, totalMonths: 6 })).toBe("3–6 of 6");
  });
});
