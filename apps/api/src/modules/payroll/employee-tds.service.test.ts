import { describe, expect, it, vi } from "vitest";
import { estimateTds } from "./employee-tds.service.js";
import type { CompensationSlice } from "./payslip-calc.js";

const salaryOf = (monthly: number, effectiveFrom: string): CompensationSlice => ({
  compensationId: effectiveFrom,
  effectiveFrom,
  effectiveTo: null,
  annualCtc: monthly * 12,
  currency: "INR",
  lines: [
    {
      componentId: "basic",
      name: "Basic",
      componentType: "earning",
      annualAmount: monthly * 12,
      taxable: true,
      payFrequency: "monthly",
      sortOrder: 0,
    },
  ],
});

/** April to November paid ₹1,00,000 a month. Today is 23 December 2026. */
const estimate = (
  salary: CompensationSlice,
  arrears = 0,
  deductions: Array<{ componentId: string; label: string; amount: number }> = [],
) =>
  estimateTds(
    {
      salaryComponent: { findFirst: vi.fn().mockResolvedValue({ tdsSettings: null }) },
      organization: { findUniqueOrThrow: vi.fn().mockResolvedValue({ fiscalYearStartMonth: 4 }) },
      payslipItem: { findMany: vi.fn().mockResolvedValue([]) },
      membership: { findMany: vi.fn().mockResolvedValue([]) },
      payslip: {
        findMany: vi.fn().mockResolvedValue(
          [4, 5, 6, 7, 8, 9, 10, 11].map((periodMonth) => ({
            entityId: "o1",
            membershipId: "m1",
            run: { periodYear: 2026, periodMonth },
            items: [
              { componentId: "basic", section: "earning", label: "Basic", amount: 100_000 },
              ...deductions.map((item) => ({ ...item, section: "deduction" })),
            ],
          })),
        ),
      },
    } as never,
    {
      entityId: "o1",
      member: {
        id: "m1",
        joinedOn: new Date("2024-01-01"),
        rejoinedOn: null,
        lastWorkingDay: null,
        employmentStints: [],
      },
      salary,
      versions: [salaryOf(100_000, "2024-01-01")],
      arrears,
      details: null,
      taxYear: 2026,
      today: "2026-12-23",
    },
  );

describe("TDS estimate for a new salary", () => {
  it("counts the months before a future date at the current salary", async () => {
    // 8 lakh paid + December at 1 lakh + 3 months at 4 lakh.
    expect(await estimate(salaryOf(400_000, "2027-01-01"))).toMatchObject({
      month: "January 2027",
      working: {
        paidIncome: 800_000,
        thisMonth: 400_000,
        expected: 900_000,
        income: 2_100_000,
        total: 214_500,
        months: 3,
        amount: 71_500,
      },
    });
  });

  it("splits a month when the salary changes inside it", async () => {
    // January: 14 days at 1 lakh and 17 days at 4 lakh.
    const result = await estimate(salaryOf(400_000, "2027-01-15"));
    expect(result!.month).toBe("January 2027");
    expect(result!.working.thisMonth).toBeCloseTo(264_516.13, 1);
    expect(result!.working.income).toBeCloseTo(1_964_516.13, 1);
  });

  it("adds what is owed for past months to the next payslip", async () => {
    expect(await estimate(salaryOf(150_000, "2026-10-01"), 100_000)).toMatchObject({
      month: "December 2026",
      // 8 lakh paid + 4 months at 1.5 lakh + 1 lakh owed for October and November.
      working: { thisMonth: 250_000, income: 1_500_000, months: 4 },
    });
  });

  it("takes TDS from the months before a future date off what is left", async () => {
    const saved = salaryOf(300_000, "2026-12-01");
    const result = await estimate({ ...saved, effectiveFrom: "2027-02-01" });
    const { withheld, withheldLater, total, due } = result!.working;
    expect(withheld).toBe(0);
    expect(due).toBe(total - withheldLater);
  });

  it("credits TDS taken under an older deduction, and no other deduction", async () => {
    // 8 lakh paid + 4 months at 2 lakh is 16 lakh. 8 months of older TDS at 5,000 is 40,000.
    const result = await estimate(salaryOf(200_000, "2026-12-01"), 0, [
      { componentId: "old-tds", label: "TDS", amount: 5_000 },
      { componentId: "old-pt", label: "Professional Tax", amount: 200 },
    ]);
    const { paidIncome, withheld, total, due, months, amount } = result!.working;
    expect(paidIncome).toBe(800_000);
    expect(withheld).toBe(40_000);
    expect(due).toBe(total - 40_000);
    expect(amount).toBe(Math.round(due / months));
  });

  it("does not estimate a salary that starts after the tax year", async () => {
    expect(await estimate(salaryOf(400_000, "2027-04-01"))).toBeNull();
  });
});
