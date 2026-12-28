import { describe, expect, it } from "vitest";
import { arrearsDue, arrearsWarning, storedUnpaidLeave, type ArrearsVersion } from "./arrears.js";

const version = (
  id: string,
  effectiveFrom: string,
  monthlyBasic: number,
  createdAt: string,
  effectiveTo: string | null = null,
): ArrearsVersion => ({
  compensationId: id,
  createdAt: new Date(createdAt),
  effectiveFrom,
  effectiveTo,
  annualCtc: monthlyBasic * 12,
  currency: "INR",
  lines: [
    {
      componentId: "basic",
      name: "Basic",
      componentType: "earning",
      annualAmount: monthlyBasic * 12,
      taxable: true,
      payFrequency: "monthly",
      sortOrder: 0,
    },
  ],
});

const august = {
  year: 2026,
  month: 8,
  currency: "INR",
  settledAt: new Date("2026-08-31T12:00:00Z"),
  manualLopDays: 0,
  unpaidLeave: null as ReadonlyMap<string, number> | null,
  paidMonthlyNet: 50_000,
};

const input = (overrides: Partial<Parameters<typeof arrearsDue>[0]> = {}) => ({
  fiscalYearStartMonth: 4,
  joinedOn: "2024-01-01",
  lastWorkingDay: null,
  versions: [
    version("old", "2025-01-01", 50_000, "2025-01-01T00:00:00Z", "2026-07-31"),
    version("raise", "2026-08-01", 60_000, "2026-09-10T00:00:00Z"),
  ],
  unpaidLeave: new Map<string, number>(),
  settled: [august],
  alreadyPaid: new Map<string, number>(),
  ...overrides,
});

describe("arrearsDue", () => {
  it("owes the difference for a published month a later raise reaches back into", () => {
    expect(arrearsDue(input())).toEqual([
      { key: "2026-08", label: "August 2026", currency: "INR", amount: 10_000 },
    ]);
  });

  it("leaves months alone when no version was created after they were finalized", () => {
    const versions = input().versions.map((row) => ({
      ...row,
      createdAt: new Date("2026-08-01T00:00:00Z"),
    }));
    expect(arrearsDue(input({ versions }))).toEqual([]);
  });

  it("does not correct Professional Tax in a published month", () => {
    const tax = {
      componentId: "pt",
      name: "Professional Tax",
      componentType: "deduction" as const,
      annualAmount: 200,
      taxable: false,
      payFrequency: "monthly",
      sortOrder: 1,
    };
    // Payroll took the slab amount in August, so the salary's own line was not deducted.
    const versions = input().versions.map((row) => ({ ...row, lines: [...row.lines, tax] }));
    expect(arrearsDue(input({ versions }))[0]?.amount).toBe(10_000);
  });

  it("subtracts arrears already paid for the month", () => {
    expect(arrearsDue(input({ alreadyPaid: new Map([["2026-08", 10_000]]) }))).toEqual([]);
    expect(arrearsDue(input({ alreadyPaid: new Map([["2026-08", 4_000]]) }))[0]?.amount).toBe(
      6_000,
    );
  });

  it("recovers an overpayment as a negative amount", () => {
    const versions = [version("cut", "2026-08-01", 45_000, "2026-09-10T00:00:00Z")];
    expect(arrearsDue(input({ versions }))[0]?.amount).toBe(-5_000);
  });

  it("uses the unpaid leave the month was paid with, not leave changed later", () => {
    const leaveApprovedLater = new Map([["2026-08-10", 1]]);
    const kept = arrearsDue(
      input({
        unpaidLeave: leaveApprovedLater,
        settled: [{ ...august, unpaidLeave: new Map() }],
      }),
    );
    expect(kept[0]?.amount).toBe(10_000);

    // Payslips from before leave was stored fall back to today's leave.
    const legacy = arrearsDue(input({ unpaidLeave: leaveApprovedLater }));
    expect(legacy[0]?.amount).toBe(8_064.52);
  });

  it("still corrects months from a rehired person's earlier stint", () => {
    const rehired = {
      joinedOn: "2026-11-01",
      earlierStints: [{ from: "2024-01-01", to: "2026-08-31" }],
    };
    expect(arrearsDue(input(rehired))[0]?.amount).toBe(10_000);
  });

  it("reads stored leave and ignores anything malformed", () => {
    expect(storedUnpaidLeave(null)).toBeNull();
    expect(storedUnpaidLeave([1])).toBeNull();
    expect(storedUnpaidLeave({ "2026-08-10": 0.5, junk: 1, "2026-08-11": "1" })).toEqual(
      new Map([["2026-08-10", 0.5]]),
    );
  });

  it("describes the months and the total for the person assigning the salary", () => {
    const warning = arrearsWarning(arrearsDue(input()));
    expect(warning.code).toBe("arrears_due");
    expect(warning.message).toContain("August 2026");
    expect(warning.message).toContain("INR 10,000");
  });
});

describe("arrears and optional components switched off", () => {
  it("does not pay arrears for a line that was switched off in the published month", () => {
    const withLunch = (row: ArrearsVersion): ArrearsVersion => ({
      ...row,
      lines: [
        ...row.lines,
        {
          componentId: "lunch",
          name: "Lunch",
          componentType: "earning",
          annualAmount: 24_000,
          taxable: true,
          payFrequency: "monthly",
          sortOrder: 1,
        },
      ],
    });
    const lines = arrearsDue(
      input({
        versions: input().versions.map(withLunch),
        settled: [{ ...august, excludedComponentIds: new Set(["lunch"]) }],
      }),
    );
    expect(lines).toEqual([
      { key: "2026-08", label: "August 2026", currency: "INR", amount: 10_000 },
    ]);
  });

  it("does not pay back the difference on an amount typed for that month", () => {
    // Basic was typed as 1,000 for August, so a later raise does not touch it.
    const lines = arrearsDue(
      input({
        settled: [{ ...august, paidMonthlyNet: 1_000, lineAmounts: new Map([["basic", 1_000]]) }],
      }),
    );
    expect(lines).toEqual([]);
  });
});
