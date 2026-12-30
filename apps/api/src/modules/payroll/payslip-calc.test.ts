import { DEFAULT_PROFESSIONAL_TAX_SLABS } from "./professional-tax.js";
import { describe, expect, it } from "vitest";
import {
  calculatePayslip,
  isPayoutMonth,
  payoutBucket,
  payoutWindow,
  payrollPeriod,
  employeeLineChanges,
  payslipLineChanges,
  type CompensationSlice,
  type CompensationSliceLine,
  type PayslipCalcInput,
} from "./payslip-calc.js";
import { DEFAULT_TDS_SETTINGS, type TdsInput } from "./salary-tds.js";

const line = (
  componentId: string,
  componentType: "earning" | "deduction" | "employer_contribution",
  annualAmount: number,
  payFrequency = "monthly",
  sortOrder = 0,
) => ({
  componentId,
  name: componentId,
  componentType,
  annualAmount,
  taxable: componentType === "earning",
  payFrequency,
  sortOrder,
});

/** 12 lakh CTC: 50k/month basic, 30k/month special, 2.4k/month employee PF, 2.4k employer PF. */
const standard = (overrides: Partial<CompensationSlice> = {}): CompensationSlice => ({
  compensationId: "v1",
  effectiveFrom: "2025-01-01",
  effectiveTo: null,
  annualCtc: 988_800,
  currency: "INR",
  lines: [
    line("Basic", "earning", 600_000, "monthly", 0),
    line("Special", "earning", 360_000, "monthly", 1),
    line("PF", "deduction", 28_800, "monthly", 2),
    line("Employer PF", "employer_contribution", 28_800, "monthly", 3),
  ],
  ...overrides,
});

const base = (overrides: Partial<PayslipCalcInput> = {}): PayslipCalcInput => ({
  year: 2026,
  month: 9,
  fiscalYearStartMonth: 4,
  joinedOn: "2024-01-01",
  lastWorkingDay: null,
  slices: [standard()],
  unpaidLeave: new Map(),
  manualLopDays: 0,
  adjustments: [],
  reimbursements: [],
  ...overrides,
});

const ok = (input: PayslipCalcInput) => {
  const result = calculatePayslip(input);
  if (!result.ok) throw new Error(result.message);
  return result;
};

const amountOf = (result: ReturnType<typeof ok>, label: string) =>
  result.items.find((item) => item.label === label)?.amount;

describe("one-time earnings", () => {
  const bonusSlice = standard({
    lines: [...standard().lines, line("Signing bonus", "earning", 24_000, "once")],
  });

  it("pays the full amount in the first eligible payroll, including a partial joining month", () => {
    const result = ok(base({ joinedOn: "2026-09-15", slices: [bonusSlice] }));
    expect(amountOf(result, "Signing bonus")).toBe(24_000);
    expect(result.items.find((item) => item.label === "Signing bonus")?.payFrequency).toBe("once");
  });

  it("does not repeat after a settled payslip paid that component", () => {
    const result = ok(
      base({
        month: 10,
        slices: [bonusSlice],
        paidOnceComponentIds: new Set(["Signing bonus"]),
      }),
    );
    expect(amountOf(result, "Signing bonus")).toBeUndefined();
  });

  it("pays only the newest one-time amount when salary changes within the month", () => {
    const older = { ...bonusSlice, effectiveTo: "2026-09-14" };
    const newer = standard({
      compensationId: "v2",
      effectiveFrom: "2026-09-15",
      lines: [...standard().lines, line("Signing bonus", "earning", 30_000, "once")],
    });
    const result = ok(base({ slices: [older, newer] }));
    expect(amountOf(result, "Signing bonus")).toBe(30_000);
    expect(result.items.filter((item) => item.label === "Signing bonus")).toHaveLength(1);
  });
});

describe("payroll period helpers", () => {
  it("uses calendar days, including leap February", () => {
    expect(payrollPeriod(2026, 2)).toEqual({ start: "2026-02-01", end: "2026-02-28", days: 28 });
    expect(payrollPeriod(2028, 2).days).toBe(29);
    expect(payrollPeriod(2026, 12)).toEqual({ start: "2026-12-01", end: "2026-12-31", days: 31 });
  });

  it("pays periodic components in the last month of each fiscal bucket", () => {
    // April fiscal year: quarters end June, September, December, March.
    expect([6, 9, 12, 3].every((m) => isPayoutMonth("quarterly", m, 4))).toBe(true);
    expect(isPayoutMonth("quarterly", 4, 4)).toBe(false);
    expect(isPayoutMonth("half_yearly", 9, 4)).toBe(true);
    expect(isPayoutMonth("half_yearly", 3, 4)).toBe(true);
    expect(isPayoutMonth("half_yearly", 6, 4)).toBe(false);
    expect(isPayoutMonth("yearly", 3, 4)).toBe(true);
    expect(isPayoutMonth("yearly", 12, 1)).toBe(true);
    expect(isPayoutMonth("monthly", 7, 4)).toBe(true);
  });

  it("builds payout windows that cross the calendar year", () => {
    expect(payoutWindow("quarterly", 2027, 2)).toEqual({ start: "2026-12-01", end: "2027-02-28" });
    expect(payoutWindow("yearly", 2027, 3)).toEqual({ start: "2026-04-01", end: "2027-03-31" });
  });
});

describe("calculatePayslip", () => {
  it("pays the full monthly structure for a full month", () => {
    const result = ok(base());
    expect(result.daysInPeriod).toBe(30);
    expect(result.paidDays).toBe(30);
    expect(amountOf(result, "Basic")).toBe(50_000);
    expect(amountOf(result, "Special")).toBe(30_000);
    expect(result.grossEarnings).toBe(80_000);
    expect(result.totalDeductions).toBe(2_400);
    expect(result.employerContributions).toBe(2_400);
    expect(result.netPay).toBe(77_600);
    expect(result.monthlyCtc).toBe(82_400);
    expect(result.lopAmount).toBe(0);
  });

  it("prorates a mid-month joiner by calendar days", () => {
    const result = ok(
      base({ joinedOn: "2026-09-16", slices: [standard({ effectiveFrom: "2026-09-16" })] }),
    );
    expect(result.employedDays).toBe(15);
    expect(result.paidDays).toBe(15);
    expect(amountOf(result, "Basic")).toBe(25_000);
    expect(result.netPay).toBe(38_800);
    expect(result.notes.map((n) => n.code)).toContain("joined_mid_month");
  });

  it("prorates a leaver up to and including the last working day", () => {
    const result = ok(base({ lastWorkingDay: "2026-09-10" }));
    expect(result.paidDays).toBe(10);
    expect(amountOf(result, "Basic")).toBe(16_666.67);
    expect(result.notes.map((n) => n.code)).toContain("left_mid_month");
  });

  it("deducts unpaid leave including half days", () => {
    const result = ok(
      base({
        unpaidLeave: new Map([
          ["2026-09-07", 1],
          ["2026-09-08", 0.5],
          // Outside the month: ignored.
          ["2026-10-01", 1],
        ]),
      }),
    );
    expect(result.unpaidLeaveDays).toBe(1.5);
    expect(result.paidDays).toBe(28.5);
    expect(amountOf(result, "Basic")).toBe(47_500);
    expect(amountOf(result, "Special")).toBe(28_500);
    expect(result.lopAmount).toBe(4_000);
    expect(result.grossEarnings + result.lopAmount).toBe(80_000);
  });

  describe("loss of pay and variable pay", () => {
    const withVariable = standard({
      lines: [
        ...standard().lines,
        { ...line("Variable Pay", "earning", 120_000), variablePay: true },
      ],
    });

    it("takes loss of pay from the fixed earnings only", () => {
      const result = ok(base({ slices: [withVariable], manualLopDays: 3 }));
      // 80,000 fixed gross ÷ 30 × 3 days.
      expect(result.lopAmount).toBe(8_000);
      expect(amountOf(result, "Basic")).toBe(45_000);
      expect(amountOf(result, "Variable Pay")).toBe(10_000);
      expect(result.grossEarnings).toBe(82_000);
    });

    it("does the same for approved unpaid leave", () => {
      const unpaidLeave = new Map([["2026-09-07", 1]]);
      const result = ok(base({ slices: [withVariable], unpaidLeave }));
      expect(result.lopAmount).toBe(2_666.67);
      expect(amountOf(result, "Variable Pay")).toBe(10_000);
    });

    it("still pays variable pay only for the days employed", () => {
      const result = ok(base({ slices: [withVariable], joinedOn: "2026-09-16", manualLopDays: 1 }));
      expect(amountOf(result, "Variable Pay")).toBe(5_000);
    });
  });

  it("does not take a payroll-only deduction switched off for the month", () => {
    const lunch = {
      componentId: "lunch",
      label: "Lunch",
      taxable: false,
      prorate: false,
      byCompensationId: [{ compensationId: "v1", annualAmount: 12_000 }],
    };
    expect(amountOf(ok(base({ payrollDeductions: [lunch] })), "Lunch")).toBe(1_000);
    const off = ok(base({ payrollDeductions: [lunch], excludedComponentIds: new Set(["lunch"]) }));
    expect(amountOf(off, "Lunch")).toBeUndefined();
    expect(off.notes.map((n) => n.message)).toContain("Not included this month: Lunch.");
  });

  it("applies extra loss-of-pay days entered by payroll, capped at paid days", () => {
    const capped = ok(base({ lastWorkingDay: "2026-09-02", manualLopDays: 5 }));
    expect(capped.manualLopDays).toBe(2);
    expect(capped.paidDays).toBe(0);
    expect(capped.grossEarnings).toBe(0);
    expect(capped.notes.map((n) => n.code)).toContain("manual_lop_capped");

    const half = ok(base({ manualLopDays: 0.5 }));
    expect(half.paidDays).toBe(29.5);
  });

  it("pays each salary version for the days it covers when pay changes mid-month", () => {
    const result = ok(
      base({
        slices: [
          standard({ compensationId: "old", effectiveTo: "2026-09-10" }),
          standard({
            compensationId: "new",
            effectiveFrom: "2026-09-11",
            annualCtc: 1_200_000,
            lines: [line("Basic", "earning", 720_000), line("Special", "earning", 480_000)],
          }),
        ],
      }),
    );
    // Basic: 50,000 × 10/30 + 60,000 × 20/30.
    expect(amountOf(result, "Basic")).toBe(56_666.67);
    expect(result.latestCompensationId).toBe("new");
    expect(result.items.find((i) => i.label === "Basic")?.monthlyRate).toBe(60_000);
    // PF only existed on the old version.
    expect(amountOf(result, "PF")).toBe(800);
    expect(result.monthlyCtc).toBe(100_000);
    expect(result.notes.map((n) => n.code)).toContain("revised_mid_month");
  });

  it("leaves days without any salary version unpaid", () => {
    const result = ok(base({ slices: [standard({ effectiveFrom: "2026-09-21" })] }));
    expect(result.unassignedDays).toBe(20);
    expect(result.paidDays).toBe(10);
    expect(result.notes.map((n) => n.code)).toContain("unassigned_days");
  });

  it("charges unpaid leave to the version that covered that day", () => {
    const result = ok(
      base({
        slices: [
          standard({ compensationId: "old", effectiveTo: "2026-09-15" }),
          standard({
            compensationId: "new",
            effectiveFrom: "2026-09-16",
            lines: [line("Basic", "earning", 1_200_000)],
          }),
        ],
        unpaidLeave: new Map([["2026-09-20", 1]]),
      }),
    );
    // Old: 50,000 × 15/30. New: 100,000 × 14/30.
    expect(amountOf(result, "Basic")).toBe(71_666.67);
    expect(result.lopAmount).toBe(3_333.33);
  });

  it("pays quarterly components only in the payout month, prorated by days employed", () => {
    const slice = standard({
      lines: [line("Basic", "earning", 600_000), line("Bonus", "earning", 120_000, "quarterly")],
    });
    expect(amountOf(ok(base({ month: 8, slices: [slice] })), "Bonus")).toBeUndefined();

    const full = ok(base({ slices: [slice], unpaidLeave: new Map([["2026-09-01", 1]]) }));
    expect(amountOf(full, "Bonus")).toBe(30_000);
    expect(full.notes.map((n) => n.code)).toContain("periodic_payout");

    // Joined 1 Aug: 61 of the 92 days in Jul–Sep.
    const partial = ok(
      base({ joinedOn: "2026-08-01", slices: [{ ...slice, effectiveFrom: "2026-08-01" }] }),
    );
    expect(amountOf(partial, "Bonus")).toBe(19_891.3);
  });

  it("adds adjustments and reimbursements, and keeps employer cost out of net pay", () => {
    const result = ok(
      base({
        adjustments: [
          { id: "a1", kind: "earning", label: "Joining bonus", amount: 10_000, taxable: true },
          {
            id: "a2",
            kind: "deduction",
            label: "Advance recovery",
            amount: 5_000.5,
            taxable: true,
          },
        ],
        reimbursements: [{ claimId: "c1", label: "Travel", amount: 1_234.56, taxable: false }],
      }),
    );
    expect(result.grossEarnings).toBe(90_000);
    expect(result.totalDeductions).toBe(7_400.5);
    expect(result.reimbursementTotal).toBe(1_234.56);
    expect(result.netPay).toBe(83_834.06);
    expect(result.items.map((i) => i.section)).toEqual([
      "earning",
      "earning",
      "earning",
      "deduction",
      "deduction",
      "employer_contribution",
      "reimbursement",
    ]);
    expect(result.items.find((i) => i.label === "Advance recovery")?.taxable).toBe(false);
  });

  it.each(["structure", "payroll", "no automatic PF"] as const)(
    "only excludes a duplicate employee PF adjustment with %s",
    (source) => {
      const pf = { ...line("employee-pf", "deduction", 11_268), name: "Employee PF Contribution" };
      const salary = standard();
      salary.lines = salary.lines.filter((component) => component.componentType !== "deduction");
      if (source === "structure") salary.lines.push(pf);
      const result = ok(
        base({
          slices: [salary],
          payrollDeductions:
            source === "payroll"
              ? [
                  {
                    componentId: pf.componentId,
                    label: pf.name,
                    taxable: false,
                    byCompensationId: [
                      { compensationId: salary.compensationId, annualAmount: 11_268 },
                    ],
                  },
                ]
              : [],
          adjustments: [
            {
              id: "duplicate",
              label: "PF (Employee's Contribution)",
              kind: "deduction",
              amount: 939,
              taxable: false,
            },
            { id: "pt", label: "Professional Tax", kind: "deduction", amount: 200, taxable: false },
            { id: "vpf", label: "Voluntary PF", kind: "deduction", amount: 100, taxable: false },
          ],
        }),
      );
      expect(result.totalDeductions).toBe(1_239);
      expect(result.items.some((item) => item.sourceId === "pt")).toBe(true);
      expect(result.items.some((item) => item.sourceId === "vpf")).toBe(true);
      const excluded = source !== "no automatic PF";
      expect(result.items.some((item) => item.sourceId === "duplicate")).toBe(!excluded);
      expect(result.excludedEmployeePfAdjustmentIds).toEqual(excluded ? ["duplicate"] : []);
      expect(result.notes.some((note) => note.code === "duplicate_employee_pf")).toBe(excluded);
    },
  );

  it("keeps totals equal to the sum of the rounded lines", () => {
    const result = ok(
      base({
        month: 7,
        slices: [
          standard({
            lines: [
              line("A", "earning", 100_000.01),
              line("B", "earning", 33_333.33),
              line("C", "earning", 77_777.77),
              line("D", "deduction", 12_345.67),
            ],
          }),
        ],
        unpaidLeave: new Map([["2026-07-14", 1]]),
      }),
    );
    const earnings = result.items.filter((i) => i.section === "earning");
    const cents = earnings.reduce((sum, i) => sum + Math.round(i.amount * 100), 0);
    expect(Math.round(result.grossEarnings * 100)).toBe(cents);
    expect(result.netPay).toBe(Number((result.grossEarnings - result.totalDeductions).toFixed(2)));
  });

  it("flags a negative net pay", () => {
    const result = ok(
      base({
        adjustments: [
          { id: "x", kind: "deduction", label: "Recovery", amount: 90_000, taxable: false },
        ],
      }),
    );
    expect(result.netPay).toBe(-12_400);
    expect(result.notes.map((n) => n.code)).toContain("negative_net_pay");
  });

  it("rejects people who were not employed or have no salary", () => {
    expect(calculatePayslip(base({ joinedOn: "2026-10-01" }))).toMatchObject({
      ok: false,
      code: "not_employed",
    });
    expect(calculatePayslip(base({ lastWorkingDay: "2026-08-31" }))).toMatchObject({
      ok: false,
      code: "not_employed",
    });
    expect(calculatePayslip(base({ slices: [] }))).toMatchObject({
      ok: false,
      code: "no_compensation",
    });
    expect(
      calculatePayslip(base({ slices: [standard({ effectiveTo: "2026-08-31" })] })),
    ).toMatchObject({ ok: false, code: "no_compensation" });
  });

  it("refuses to mix currencies", () => {
    const result = calculatePayslip(
      base({
        slices: [
          standard({ effectiveTo: "2026-09-10" }),
          standard({ compensationId: "usd", effectiveFrom: "2026-09-11", currency: "USD" }),
        ],
      }),
    );
    expect(result).toMatchObject({ ok: false, code: "currency_mismatch" });
  });

  it("ignores a currency change that only touched earlier months", () => {
    const result = ok(
      base({
        slices: [
          standard({ compensationId: "usd", currency: "USD", effectiveTo: "2026-06-30" }),
          standard({ compensationId: "inr", effectiveFrom: "2026-07-01" }),
        ],
      }),
    );
    expect(result.currency).toBe("INR");
    expect(amountOf(result, "Basic")).toBe(50_000);
  });

  it("pays each periodic day from one version even when an older one was left open", () => {
    const bonus = (annual: number) => [
      line("Basic", "earning", 600_000),
      line("Bonus", "earning", annual, "quarterly"),
    ];
    // The July version was never closed when the August raise was added.
    const result = ok(
      base({
        slices: [
          standard({ compensationId: "jul", effectiveFrom: "2026-07-01", lines: bonus(120_000) }),
          standard({ compensationId: "aug", effectiveFrom: "2026-08-01", lines: bonus(240_000) }),
        ],
      }),
    );
    // 31 of 92 days at 30k a quarter plus 61 of 92 days at 60k a quarter.
    expect(amountOf(result, "Bonus")).toBe(49_891.3);
  });

  it("pays a leaver the periodic share earned up to the last working day", () => {
    const slice = standard({
      lines: [line("Basic", "earning", 600_000), line("Bonus", "earning", 120_000, "quarterly")],
    });
    // Fiscal year from April: Jul–Sep is a bucket, so August is not a payout month.
    const result = ok(base({ month: 8, lastWorkingDay: "2026-08-15", slices: [slice] }));
    // 1 Jul – 15 Aug is 46 of the 92 days in the bucket.
    expect(amountOf(result, "Bonus")).toBe(15_000);
    expect(result.notes.map((n) => n.code)).toContain("periodic_final_share");

    const staying = ok(base({ month: 8, slices: [slice] }));
    expect(amountOf(staying, "Bonus")).toBeUndefined();
  });

  it("keeps paying months worked before a rehire, and nothing in between", () => {
    const rehired = {
      joinedOn: "2026-11-01",
      earlierStints: [{ from: "2024-01-01", to: "2026-08-31" }],
    };
    const august = ok(base({ ...rehired, month: 8 }));
    expect(august.employedDays).toBe(31);
    expect(amountOf(august, "Basic")).toBe(50_000);

    expect(calculatePayslip(base({ ...rehired, month: 9 }))).toMatchObject({
      ok: false,
      code: "not_employed",
    });
    expect(amountOf(ok(base({ ...rehired, month: 11 })), "Basic")).toBe(50_000);
  });

  it("pays both stints when someone leaves and rejoins in the same month", () => {
    const result = ok(
      base({
        joinedOn: "2026-09-21",
        earlierStints: [{ from: "2024-01-01", to: "2026-09-10" }],
      }),
    );
    expect(result.employedDays).toBe(20);
    expect(amountOf(result, "Basic")).toBe(33_333.33);
    expect(result.notes.map((n) => n.message)).toEqual(
      expect.arrayContaining([
        "Last working day 2026-09-10; pay is prorated.",
        "Rejoined on 2026-09-21; pay is prorated.",
      ]),
    );
  });

  it("does not pay a periodic share twice across a rehire", () => {
    const slice = standard({
      lines: [line("Basic", "earning", 600_000), line("Bonus", "earning", 120_000, "quarterly")],
    });
    const rehired = {
      joinedOn: "2026-09-01",
      earlierStints: [{ from: "2024-01-01", to: "2026-08-15" }],
      slices: [slice],
    };
    // Leaving month: 1 Jul – 15 Aug is 46 of 92 days, settled then.
    expect(amountOf(ok(base({ ...rehired, month: 8 })), "Bonus")).toBe(15_000);
    // Payout month: only September's 30 days in the new stint.
    expect(amountOf(ok(base({ ...rehired, month: 9 })), "Bonus")).toBe(9_782.61);
  });

  it("prorates a payroll deduction across a mid-month salary revision", () => {
    const result = ok(
      base({
        year: 2026,
        month: 6,
        slices: [
          standard({
            compensationId: "early",
            effectiveFrom: "2026-01-01",
            effectiveTo: "2026-06-15",
            annualCtc: 600_000,
            lines: [
              line("Basic", "earning", 300_000),
              line("Special", "earning", 300_000, "monthly", 1),
            ],
          }),
          standard({
            compensationId: "later",
            effectiveFrom: "2026-06-16",
            effectiveTo: null,
            annualCtc: 1_200_000,
            lines: [
              line("Basic", "earning", 600_000),
              line("Special", "earning", 600_000, "monthly", 1),
            ],
          }),
        ],
        payrollDeductions: [
          {
            componentId: "pf",
            label: "Employee PF",
            taxable: false,
            byCompensationId: [
              { compensationId: "early", annualAmount: 36_000 },
              { compensationId: "later", annualAmount: 72_000 },
            ],
          },
        ],
      }),
    );
    expect(amountOf(result, "Employee PF")).toBe(4_500);
    expect(result.grossEarnings).toBe(75_000);
    expect(result.netPay).toBe(70_500);
  });

  it("reports the unpaid leave it counted, day by day", () => {
    const result = ok(
      base({
        unpaidLeave: new Map([
          ["2026-09-03", 0.5],
          ["2026-10-01", 1],
        ]),
      }),
    );
    expect(result.unpaidLeaveByDay).toEqual({ "2026-09-03": 0.5 });
  });

  it("finds the fiscal bucket a month belongs to", () => {
    expect(payoutBucket("quarterly", 2026, 8, 4)).toEqual({
      start: "2026-07-01",
      end: "2026-09-30",
    });
    expect(payoutBucket("yearly", 2026, 5, 4)).toEqual({ start: "2026-04-01", end: "2027-03-31" });
    expect(payoutBucket("half_yearly", 2027, 1, 4)).toEqual({
      start: "2026-10-01",
      end: "2027-03-31",
    });
  });
});

describe("Gross container lines", () => {
  const grossSlice = standard({
    annualCtc: 204_000,
    lines: [
      {
        ...line("Monthly Gross", "earning", 204_000, "monthly", 0),
        calculationMethod: "fixed",
      },
      {
        ...line("Basic", "earning", 102_000, "monthly", 1),
        calculationMethod: "percent_of_component",
        referenceComponentId: "Monthly Gross",
        percent: 50,
      },
      {
        ...line("HRA", "earning", 81_600, "monthly", 2),
        calculationMethod: "percent_of_component",
        referenceComponentId: "Monthly Gross",
        percent: 40,
      },
      {
        ...line("Allowance", "earning", 20_400, "monthly", 3),
        calculationMethod: "percent_of_component",
        referenceComponentId: "Monthly Gross",
        percent: 10,
      },
    ],
  });

  it("pays the parts of a Gross line and not the Gross line itself", () => {
    const result = ok(base({ slices: [grossSlice] }));
    expect(result.grossEarnings).toBe(17_000);
    expect(amountOf(result, "Monthly Gross")).toBeUndefined();
  });

  it("keeps paying every line of a version saved without calculation methods", () => {
    const result = ok(base());
    expect(result.grossEarnings).toBe(80_000);
  });
});

describe("optional components switched off for a month", () => {
  it("does not pay an excluded line and leaves a note", () => {
    const result = ok(base({ excludedComponentIds: new Set(["Special"]) }));
    expect(result.grossEarnings).toBe(50_000);
    expect(amountOf(result, "Special")).toBeUndefined();
    expect(result.notes.map((note) => note.code)).toContain("component_excluded");
  });

  it("stays off across two salary versions in the month", () => {
    const older = standard({ effectiveTo: "2026-09-15" });
    const newer = standard({ compensationId: "v2", effectiveFrom: "2026-09-16" });
    const result = ok(base({ slices: [older, newer], excludedComponentIds: new Set(["Special"]) }));
    expect(amountOf(result, "Special")).toBeUndefined();
  });
});

describe("extra days worked", () => {
  it("pays monthly earnings per calendar day for each extra day", () => {
    const result = ok(base({ extraDays: 2 }));
    const extra = result.items.find((item) => item.source === "extra_days");
    expect(extra).toMatchObject({
      section: "earning",
      label: "Extra days pay (2 days)",
      amount: 5_333.33,
      taxable: true,
      // A month's pay in the rate column misreads as the rate for these days.
      monthlyRate: null,
    });
    expect(result.extraDays).toBe(2);
    expect(result.extraDaysAmount).toBe(5_333.33);
    expect(result.grossEarnings).toBe(85_333.33);
  });

  it("pays the same extra amount when loss-of-pay days are also entered", () => {
    const result = ok(base({ manualLopDays: 3, extraDays: 2 }));
    expect(result.items.find((item) => item.source === "extra_days")?.amount).toBe(5_333.33);
    expect(sum([amountOf(result, "Basic"), amountOf(result, "Special")])).toBe(72_000);
  });

  it("keeps a non-taxable earning's share of extra days non-taxable", () => {
    const special = { ...line("Special", "earning", 360_000, "monthly", 1), taxable: false };
    const slice = standard({
      lines: standard().lines.map((row) => (row.componentId === "Special" ? special : row)),
    });
    const result = ok(base({ slices: [slice], extraDays: 2 }));
    const extra = result.items.filter((item) => item.source === "extra_days");
    expect(extra.map((item) => [item.amount, item.taxable])).toEqual([
      [3_333.33, true],
      [2_000, false],
    ]);
    expect(result.extraDaysAmount).toBe(5_333.33);
  });

  it("does not count lines switched off this month", () => {
    const result = ok(base({ extraDays: 1, excludedComponentIds: new Set(["Special"]) }));
    expect(result.items.find((item) => item.source === "extra_days")?.amount).toBe(1_666.67);
  });
});

describe("reimbursements added by finance", () => {
  it("puts a reimbursement adjustment in reimbursements, not in gross", () => {
    const plain = ok(base());
    const result = ok(
      base({
        adjustments: [
          { id: "a1", kind: "reimbursement", label: "Fuel", amount: 1_200, taxable: false },
        ],
      }),
    );
    const item = result.items.find((row) => row.label === "Fuel");
    expect(item?.section).toBe("reimbursement");
    expect(item?.taxable).toBe(false);
    expect(result.reimbursementTotal).toBe(1_200);
    expect(result.grossEarnings).toBe(plain.grossEarnings);
    expect(result.netPay).toBe(plain.netPay + 1_200);
  });
});

describe("payroll-only deductions without proration", () => {
  const pt = (prorate?: boolean) => ({
    componentId: "pt",
    label: "Professional Tax",
    taxable: false,
    ...(prorate === undefined ? {} : { prorate }),
    byCompensationId: [{ compensationId: "v1", annualAmount: 2_400 }],
  });

  it("deducts the full month when proration is off", () => {
    const result = ok(base({ manualLopDays: 15, payrollDeductions: [pt(false)] }));
    expect(amountOf(result, "Professional Tax")).toBe(200);
  });

  it("splits by paid days by default", () => {
    const result = ok(base({ manualLopDays: 15, payrollDeductions: [pt()] }));
    expect(amountOf(result, "Professional Tax")).toBe(100);
  });

  it("follows the newest salary when it no longer has the deduction", () => {
    const slices = [
      { ...standard(), effectiveTo: "2026-09-15" },
      { ...standard(), compensationId: "v2", effectiveFrom: "2026-09-16" },
    ];
    const moved = (prorate: boolean) => ({
      ...pt(prorate),
      byCompensationId: [
        { compensationId: "v1", annualAmount: 2_400 },
        { compensationId: "v2", annualAmount: 0 },
      ],
    });
    const deducted = (prorate: boolean) =>
      ok(base({ slices, payrollDeductions: [moved(prorate)] })).items.find(
        (item) => item.label === "Professional Tax",
      )?.amount;
    expect(deducted(false)).toBeUndefined();
    expect(deducted(true)).toBe(100);
  });

  describe("when the salary's own line becomes payroll-only mid-month", () => {
    const own = (id: string, annualAmount = 2_400) => ({
      ...line(id, "deduction", annualAmount),
      name: id === "pt" ? "Professional Tax" : id,
    });
    const switched = (
      ownIn: "v1" | "v2",
      options: { prorate?: boolean; id?: string; ownAmount?: number; label?: string } = {},
    ) => {
      const { prorate = false, id = "pt", ownAmount, label = "Professional Tax" } = options;
      const slice = (compensationId: string, from: string, to: string | null) => ({
        ...standard(),
        compensationId,
        effectiveFrom: from,
        effectiveTo: to,
        lines: [
          line("Basic", "earning", 720_000),
          ...(ownIn === compensationId ? [own(id, ownAmount)] : []),
        ],
      });
      const result = ok(
        base({
          slices: [slice("v1", "2026-04-01", "2026-09-15"), slice("v2", "2026-09-16", null)],
          payrollDeductions: [
            {
              ...pt(prorate),
              label,
              byCompensationId: ["v1", "v2"].map((compensationId) => ({
                compensationId,
                annualAmount: compensationId === ownIn ? 0 : 2_400,
              })),
            },
          ],
        }),
      );
      return result.totalDeductions;
    };

    it("deducts one full month in either direction", () => {
      expect(switched("v1")).toBe(200);
      expect(switched("v2")).toBe(200);
      expect(switched("v1", { prorate: true })).toBe(200);
    });

    it("matches employee PF by name, as it can be another component", () => {
      expect(switched("v1", { id: "Provident Fund", label: "Employee PF" })).toBe(200);
      expect(switched("v2", { id: "Provident Fund", label: "Employee PF" })).toBe(200);
    });

    it("never refunds days already deducted at a higher rate", () => {
      expect(switched("v1", { ownAmount: 7_200 })).toBe(300);
    });
  });
});

describe("Professional Tax (India)", () => {
  const professionalTax = { id: "PT", slabs: DEFAULT_PROFESSIONAL_TAX_SLABS, withheld: 0 };
  const paid = (monthly: number, over: Partial<PayslipCalcInput> = {}) =>
    ok(
      base({
        slices: [
          standard({
            lines: [
              line("Basic", "earning", monthly * 12),
              line("Professional Tax", "deduction", 200),
            ],
          }),
        ],
        professionalTax,
        ...over,
      }),
    );
  const taxes = (result: ReturnType<typeof ok>) =>
    result.items.filter((item) => /professional tax/i.test(item.label)).map((item) => item.amount);

  it("takes the whole slab amount for the month instead of the salary's own line", () => {
    expect(taxes(paid(15_000))).toEqual([]);
    expect(taxes(paid(18_000))).toEqual([150]);
    expect(taxes(paid(50_000))).toEqual([200]);
    expect(taxes(paid(50_000, { professionalTax: null }))).toEqual([16.67]);
  });

  it("follows what is earned that month", () => {
    // Half of September unpaid leaves 15,000. A bonus takes 15,000 above 20,000.
    expect(taxes(paid(30_000, { manualLopDays: 15 }))).toEqual([]);
    const bonus = {
      id: "b",
      kind: "earning" as const,
      label: "Bonus",
      amount: 6_000,
      taxable: true,
    };
    expect(taxes(paid(15_000, { adjustments: [bonus] }))).toEqual([200]);
  });

  it("is not taken again when it was typed in for the month", () => {
    const typed = {
      id: "t",
      kind: "deduction" as const,
      label: "Professional Tax",
      amount: 200,
      taxable: false,
    };
    expect(taxes(paid(50_000, { adjustments: [typed] }))).toEqual([200]);
  });

  it("asks for the earlier state only while tax is taken without a reviewed amount", () => {
    const unknown = { professionalTax: { ...professionalTax, earlierStateUnknown: true } };
    const asks = (result: ReturnType<typeof ok>) =>
      result.notes.some((note) => note.code === "professional_tax_state_missing");
    const typed = {
      id: "t",
      kind: "deduction" as const,
      label: "Professional Tax",
      amount: 100,
      taxable: false,
    };
    expect(asks(paid(50_000, unknown))).toBe(true);
    expect(asks(paid(50_000))).toBe(false);
    expect(asks(paid(15_000, unknown))).toBe(false);
    const reviewed = paid(50_000, { ...unknown, adjustments: [typed] });
    expect(asks(reviewed)).toBe(false);
    expect(taxes(reviewed)).toEqual([100]);
  });

  it("applies to rupee salaries only", () => {
    const usd = standard({ currency: "USD", lines: [line("Basic", "earning", 600_000)] });
    expect(taxes(paid(50_000, { slices: [usd] }))).toEqual([]);
  });
});

const sum = (values: Array<number | undefined>) =>
  values.reduce<number>((total, value) => total + (value ?? 0), 0);

describe("Indian salary TDS", () => {
  const tds = (over: Partial<TdsInput> = {}, details: Partial<TdsInput["details"]> = {}) => ({
    id: "system-tds",
    year: 2026,
    settings: DEFAULT_TDS_SETTINGS,
    settingsYear: 2026,
    details: {
      ownPay: 0,
      ownTax: 0,
      previousCompany: null,
      previousPay: 0,
      previousTax: 0,
      ...details,
    },
    paidIncome: 0,
    withheld: 0,
    notes: [],
    ...over,
  });
  const earning = (over: Partial<CompensationSliceLine> = {}): CompensationSliceLine => ({
    componentId: "basic",
    name: "Basic",
    componentType: "earning",
    annualAmount: 3_600_000,
    taxable: true,
    payFrequency: "monthly",
    sortOrder: 0,
    ...over,
  });
  const november = (lines: CompensationSliceLine[], over: Partial<PayslipCalcInput> = {}) =>
    base({
      month: 11,
      joinedOn: "2026-11-01",
      slices: [standard({ effectiveFrom: "2026-11-01", lines })],
      tds: tds(),
      ...over,
    });
  const codes = (result: { notes: Array<{ code: string }> }) => result.notes.map((n) => n.code);
  const TDS = "TDS (India)";

  it("taxes both companies' pay together, then takes off the TDS they deducted", () => {
    const alone = ok(november([earning()]));
    expect(alone.tds).toMatchObject({ income: 1_500_000, total: 97_500, months: 5 });
    expect(amountOf(alone, TDS)).toBe(19_500);
    const moved = ok(
      november([earning()], { tds: tds({}, { previousPay: 370_000, previousTax: 30_000 }) }),
    );
    // 18,70,000 - 75,000 = 17,95,000 taxable: 1,59,000 tax + 4% cess.
    expect(moved.tds).toMatchObject({ income: 1_870_000, total: 165_360, due: 135_360 });
    expect(amountOf(moved, TDS)).toBe(27_072);
    // Neither salary is above the limit alone, but together they are.
    const small = ok(
      november([earning({ annualAmount: 2_160_000 })], {
        tds: tds({}, { previousPay: 600_000, previousTax: 0 }),
      }),
    );
    expect(small.tds).toMatchObject({ income: 1_500_000, total: 97_500 });
    const atLimit = ok(
      november([earning({ annualAmount: 2_160_000 })], { tds: tds({}, { previousPay: 375_000 }) }),
    );
    expect(atLimit.tds).toMatchObject({ income: 1_275_000, total: 0 });
  });

  it("deducts the same each month when a bonus is paid in March", () => {
    const lines = [
      earning({ annualAmount: 1_800_000 }),
      earning({
        componentId: "bonus",
        name: "Bonus",
        payFrequency: "yearly",
        annualAmount: 120_000,
      }),
    ];
    const slices = [standard({ effectiveFrom: "2026-04-01", lines })];
    let paidIncome = 0;
    let withheld = 0;
    const deducted: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const result = ok(
        base({
          year: i < 9 ? 2026 : 2027,
          month: ((i + 3) % 12) + 1,
          fiscalYearStartMonth: 4,
          joinedOn: "2026-04-01",
          slices,
          tds: tds({ paidIncome, withheld }),
        }),
      );
      deducted.push(amountOf(result, TDS)!);
      paidIncome += result.grossEarnings;
      withheld += amountOf(result, TDS)!;
    }
    expect(Math.max(...deducted) - Math.min(...deducted)).toBeLessThanOrEqual(1);
    // 19,20,000 of pay: 18,45,000 taxable, 1,69,000 tax, 1,75,760 with cess.
    expect(withheld).toBe(175_760);
  });

  it("counts pay from before Kaarya, and stops at the last working day", () => {
    const own = ok(november([earning()], { tds: tds({}, { ownPay: 300_000, ownTax: 10_000 }) }));
    expect(own.tds).toMatchObject({ income: 1_800_000, ownPay: 300_000, ownTax: 10_000 });
    const leaver = ok(november([earning()], { lastWorkingDay: "2027-01-31" }));
    expect(leaver.tds).toMatchObject({ income: 900_000, months: 3, total: 0 });
  });

  it("does not push net pay below zero in an unpaid month", () => {
    const result = ok(november([earning()], { manualLopDays: 30, tds: tds({ paidIncome: 2e6 }) }));
    expect(amountOf(result, TDS)).toBeUndefined();
    expect(result.netPay).toBe(0);
    expect(codes(result)).toContain("tds_held_back");
  });

  it("deducts TDS once when an older TDS item is also active", () => {
    const old = {
      componentId: "old",
      label: "Tax Deducted at Source",
      taxable: false,
      prorate: false,
      byCompensationId: [{ compensationId: standard().compensationId, annualAmount: 60_000 }],
    };
    const both = ok(november([earning()], { payrollDeductions: [old] }));
    expect(amountOf(both, old.label)).toBeUndefined();
    expect(codes(both)).toContain("duplicate_tds");
    const without = ok(november([earning()], { payrollDeductions: [old], tds: null }));
    expect(amountOf(without, old.label)).toBe(5000);
  });

  it("applies to everyone without saved details, and never twice through a template line", () => {
    const line = earning({
      componentId: "system-tds",
      name: TDS,
      componentType: "deduction",
      annualAmount: 0,
    });
    for (const lines of [[earning()], [earning(), line]]) {
      const result = ok(november(lines, { tds: tds({ details: null }) }));
      expect(amountOf(result, TDS)).toBe(19_500);
      expect(result.items.filter((item) => item.label === TDS)).toHaveLength(1);
    }
    const excluded = ok(november([earning()], { excludedComponentIds: new Set(["system-tds"]) }));
    expect(amountOf(excluded, TDS)).toBeUndefined();
  });

  it("adds no line and no reminders for someone who could not owe tax", () => {
    const notes = [{ code: "tds_no_pan", message: "No PAN" }];
    const low = ok(november([earning({ annualAmount: 600_000 })], { tds: tds({ notes }) }));
    expect(low.tds).toMatchObject({ total: 0, amount: 0 });
    expect(amountOf(low, TDS)).toBeUndefined();
    expect(codes(low)).not.toContain("tds_no_pan");
    expect(codes(ok(november([earning()], { tds: tds({ notes }) })))).toContain("tds_no_pan");
    // 18 lakh a year for five months is not taxed yet, but would be with the months left out.
    const part = ok(november([earning({ annualAmount: 1_800_000 })], { tds: tds({ notes }) }));
    expect(part.tds).toMatchObject({ total: 0 });
    expect(codes(part)).toContain("tds_no_pan");
  });

  it("leaves salaries in another currency alone", () => {
    const slices = [standard({ effectiveFrom: "2026-11-01", currency: "USD", lines: [earning()] })];
    const result = ok(november([], { slices }));
    expect(result.tds).toBeNull();
    expect(codes(result)).not.toContain("payroll_deduction_failed");
  });

  it("adds surcharge above ₹50 lakh of taxable pay", () => {
    const high = ok(november([earning({ annualAmount: 13_200_000 })]));
    // 55,00,000 - 75,000 = 54,25,000 taxable: 12,07,500 tax + 10% surcharge, then 4% cess.
    expect(high.tds).toMatchObject({ surcharge: 120_750, total: 1_381_380 });
    expect(amountOf(high, TDS)).toBe(276_276);
  });
});

describe("amounts typed for one payslip", () => {
  const typed = (amounts: Record<string, number>) => ({
    lineAmounts: new Map(Object.entries(amounts)),
  });

  it("pays the typed amount and leaves the other lines alone", () => {
    const result = ok(base(typed({ Special: 12_000.5, PF: 1_000 })));
    expect(amountOf(result, "Special")).toBe(12_000.5);
    expect(amountOf(result, "Basic")).toBe(50_000);
    expect(result.netPay).toBe(61_000.5);
  });

  it("does not take loss of pay from a typed amount", () => {
    const result = ok(base({ ...typed({ Special: 12_000 }), manualLopDays: 3 }));
    expect(amountOf(result, "Special")).toBe(12_000);
    expect(amountOf(result, "Basic")).toBe(45_000);
    expect(result.lopAmount).toBe(5_000);
  });

  it("uses one typed amount when a deduction has two lines", () => {
    const pf = {
      componentId: "PF",
      label: "PF",
      taxable: false,
      byCompensationId: [{ compensationId: "v1", annualAmount: 12_000 }],
    };
    const result = ok(base({ ...typed({ PF: 700 }), payrollDeductions: [pf] }));
    expect(result.totalDeductions).toBe(700);
  });

  it("keeps a typed tax line when a line left out with it takes pay below the limit", () => {
    const input = base({
      ...typed({ PT: 150 }),
      excludedComponentIds: new Set(["Basic", "Special"]),
      professionalTax: { id: "PT", slabs: DEFAULT_PROFESSIONAL_TAX_SLABS, withheld: 0 },
    });
    const saved = {
      componentId: "PT",
      section: "deduction" as const,
      label: "Professional Tax",
      calculated: 200,
      amount: 150,
    };
    expect(amountOf(ok(input), "Professional Tax")).toBe(150);
    expect(payslipLineChanges(input, [saved])).toContainEqual({ ...saved, calculated: 0 });
  });

  it("works tax out on the typed earnings, and lets TDS be typed or removed", () => {
    const tax: TdsInput = {
      id: "system-tds",
      year: 2026,
      settings: DEFAULT_TDS_SETTINGS,
      settingsYear: 2026,
      details: null,
      paidIncome: 1_500_000,
      withheld: 0,
      notes: [],
    };
    const tdsOf = (overrides: Partial<PayslipCalcInput>) =>
      amountOf(ok(base({ tds: tax, ...overrides })), "TDS (India)");
    expect(tdsOf(typed({ Special: 10_000 }))).toBeLessThan(tdsOf({})!);
    expect(tdsOf(typed({ "system-tds": 3_000 }))).toBe(3_000);
    expect(ok(base({ tds: tax, ...typed({ "system-tds": 3_000 }) })).tds?.amount).toBe(3_000);
    expect(tdsOf({ excludedComponentIds: new Set(["system-tds"]) })).toBeUndefined();
  });

  it("does not bring back an older TDS line when TDS is removed", () => {
    const slice = standard({
      lines: [...standard().lines, line("TDS", "deduction", 60_000)],
    });
    const result = ok(
      base({
        slices: [slice],
        tds: { id: "system-tds", notes: [] } as unknown as TdsInput,
        excludedComponentIds: new Set(["system-tds"]),
      }),
    );
    expect(amountOf(result, "TDS")).toBeUndefined();
  });

  it("replaces Professional Tax", () => {
    const professionalTax = { id: "pt", slabs: DEFAULT_PROFESSIONAL_TAX_SLABS, withheld: 0 };
    const result = ok(base({ professionalTax, ...typed({ pt: 50 }) }));
    expect(amountOf(result, "Professional Tax")).toBe(50);
  });

  it("lists what was changed with the amount payroll worked out", () => {
    const input = base({
      ...typed({ PF: 1_000 }),
      excludedComponentIds: new Set(["Special"]),
    });
    expect(payslipLineChanges(input, [])).toEqual([
      {
        componentId: "Special",
        section: "earning",
        label: "Special",
        calculated: 30_000,
        amount: null,
      },
      { componentId: "PF", section: "deduction", label: "PF", calculated: 2_400, amount: 1_000 },
    ]);
  });

  it("keeps a typed amount while its line is not due", () => {
    const saved = {
      componentId: "Gone",
      section: "earning" as const,
      label: "Gone",
      calculated: 500,
      amount: 400,
    };
    expect(payslipLineChanges(base(typed({ Gone: 400 })), [saved])).toEqual([
      { ...saved, calculated: 0 },
    ]);
  });
});

describe("Billables reimbursements changed on one payslip", () => {
  const claims = [
    { claimId: "c1", lineId: "b:1", label: "Taxi", amount: 951, taxable: false },
    { claimId: "c2", lineId: "b:2", label: "Hotel", amount: 1_650, taxable: false },
  ];

  it("leaves one out and pays another as typed", () => {
    const input = base({
      reimbursements: claims,
      excludedComponentIds: new Set(["b:1"]),
      lineAmounts: new Map([["b:2", 1_500]]),
    });
    const result = ok(input);
    expect(amountOf(result, "Taxi")).toBeUndefined();
    expect(amountOf(result, "Hotel")).toBe(1_500);
    expect(result.reimbursementTotal).toBe(1_500);
    expect(payslipLineChanges(input, [])).toEqual([
      {
        componentId: "b:1",
        section: "reimbursement",
        label: "Taxi",
        calculated: 951,
        amount: null,
      },
      {
        componentId: "b:2",
        section: "reimbursement",
        label: "Hotel",
        calculated: 1_650,
        amount: 1_500,
      },
    ]);
  });

  it("keeps the reason, and never pays more than the claim", () => {
    const saved = {
      componentId: "b:2",
      section: "reimbursement" as const,
      label: "Hotel",
      calculated: 1_650,
      amount: 1_500,
      reason: "Room service not covered",
    };
    const input = base({
      reimbursements: claims,
      lineAmounts: new Map([["b:2", 1_500]]),
    });
    expect(payslipLineChanges(input, [saved])).toEqual([saved]);

    const lowered = { ...input, reimbursements: [{ ...claims[1]!, amount: 1_400 }] };
    expect(amountOf(ok(lowered), "Hotel")).toBe(1_400);
    expect(payslipLineChanges(lowered, [saved])).toEqual([]);
  });

  it("forgets a change once the claim is no longer payable here", () => {
    const saved = {
      componentId: "b:1",
      section: "reimbursement" as const,
      label: "Taxi",
      calculated: 951,
      amount: null,
    };
    const input = base({ excludedComponentIds: new Set(["b:1"]) });
    expect(payslipLineChanges(input, [saved])).toEqual([]);
  });
});

it("shows employees only the reimbursements paid at another amount", () => {
  const change = (section: "earning" | "reimbursement", amount: number | null) => ({
    componentId: `${section}:${amount}`,
    section,
    label: "Line",
    calculated: 100,
    amount,
  });
  const paid = change("reimbursement", 80);
  expect(employeeLineChanges([change("earning", 80), change("reimbursement", null), paid])).toEqual(
    [paid],
  );
});
