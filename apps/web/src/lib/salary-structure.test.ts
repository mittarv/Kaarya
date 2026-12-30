import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  amountInWords,
  FORMULA_PRESETS,
  breakupTotals,
  ctcStartDate,
  professionalTaxOn,
  describeRule,
  firstOfNextMonthIso,
  formatAmount,
  formatMonthly,
  formatPayout,
  formatPlainNumber,
  optionalIdsOf,
} from "./salary-structure";

describe("salary-structure helpers", () => {
  it("starts a revision on the saved CTC's date, and a first CTC today", () => {
    const today = "2026-12-25";
    const saved = [
      { membershipId: "m1", status: "scheduled", effectiveFrom: "2027-04-01" },
      { membershipId: "m1", status: "current", effectiveFrom: "2026-05-01" },
      { membershipId: "m2", status: "scheduled", effectiveFrom: "2027-01-01" },
    ];
    assert.equal(ctcStartDate(saved, "m1", today), "2026-05-01");
    assert.equal(ctcStartDate(saved, "m2", today), today);
    assert.equal(ctcStartDate(saved, "", today), today);
  });

  it("starts the optional ticks from the salary being reassigned, else the current one", () => {
    const salary = (status: string, componentId: string, optionalPayrollIds: string[]) => ({
      membershipId: "m1",
      status,
      lines: [{ componentId }],
      optionalPayrollIds,
    });
    const current = salary("current", "basic", ["lunch"]);
    const scheduled = salary("scheduled", "meal", ["gym"]);
    const saved = [scheduled, current];
    assert.deepEqual(optionalIdsOf(saved, "m1", scheduled), ["meal", "gym"]);
    assert.deepEqual(optionalIdsOf(saved, "m1"), ["basic", "lunch"]);
    assert.deepEqual(optionalIdsOf(saved, "m2"), []);
  });

  it("describes amounts in lakh and crore for INR", () => {
    assert.equal(amountInWords(800_000, "INR"), "8 lakh");
    assert.equal(amountInWords(1_250_000, "INR"), "12 lakh 50 thousand");
    assert.equal(amountInWords(25_000_000, "INR"), "2 crore 50 lakh");
    assert.equal(amountInWords(75_000, "INR"), "75 thousand");
    assert.equal(amountInWords(75_000.5, "INR"), "75 thousand 1");
    assert.equal(amountInWords(999, "INR"), "");
  });

  it("describes other currencies in thousands and millions", () => {
    assert.equal(amountInWords(1_500_000, "USD"), "1 million 500 thousand");
    assert.equal(amountInWords(60_000, "USD"), "60 thousand");
  });

  it("groups INR digits the Indian way", () => {
    assert.equal(formatPlainNumber(800_000, "INR"), "8,00,000");
    assert.match(formatAmount(800_000, "INR"), /8,00,000/);
  });

  it("rounds monthly amounts to whole units", () => {
    assert.match(formatMonthly(400_000, "INR"), /33,333$/);
  });

  it("shows masked values unchanged", () => {
    assert.equal(formatAmount("••••", "INR"), "••••");
    assert.equal(formatMonthly("••••", "INR"), "••••");
  });

  it("writes rules as plain sentences", () => {
    const names = new Map([["basic", "Basic"]]);
    const nameOf = (id: string) => names.get(id);
    assert.equal(
      describeRule({ calculationMethod: "percent_of_ctc", percent: "50" }, "INR", nameOf),
      "50% of CTC",
    );
    assert.equal(
      describeRule(
        { calculationMethod: "percent_of_component", percent: "40", referenceComponentId: "basic" },
        "INR",
        nameOf,
      ),
      "40% of Basic",
    );
    assert.equal(
      describeRule({ calculationMethod: "remaining_of_ctc" }, "INR", nameOf),
      "Balance of CTC",
    );
  });

  it("totals a breakup into CTC and take-home", () => {
    const totals = breakupTotals([
      { componentType: "earning", annualAmount: 600_000 },
      { componentType: "employer_contribution", annualAmount: 21_600 },
      { componentType: "deduction", annualAmount: "21600" },
    ]);
    assert.deepEqual(totals, {
      earnings: 600_000,
      employer: 21_600,
      deductions: 21_600,
      ctc: 621_600,
      takeHome: 578_400,
      monthly: {
        earnings: 50_000,
        employer: 1_800,
        deductions: 1_800,
        ctc: 51_800,
        takeHome: 48_200,
      },
      periodic: [],
    });
    assert.equal(breakupTotals([{ componentType: "earning", annualAmount: "••••" }]), null);
  });

  it("skips a Monthly Gross base that is only a breakdown reference", () => {
    const totals = breakupTotals([
      {
        componentId: "gross",
        componentName: "Monthly Gross",
        componentType: "earning",
        calculationMethod: "fixed",
        annualAmount: 204_000,
      },
      {
        componentId: "basic",
        componentName: "Basic Pay",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 50,
        referenceComponentId: "gross",
        annualAmount: 102_000,
      },
      {
        componentId: "hra",
        componentName: "HRA",
        componentType: "earning",
        calculationMethod: "percent_of_component",
        percent: 40,
        referenceComponentId: "basic",
        annualAmount: 40_800,
      },
      {
        componentId: "special",
        componentName: "Special Allowance",
        componentType: "earning",
        calculationMethod: "remaining_of_ctc",
        annualAmount: 61_200,
      },
    ]);
    assert.equal(totals?.earnings, 204_000);
    assert.equal(totals?.ctc, 204_000);
    assert.equal(totals?.monthly.earnings, 17_000);
  });

  it("preserves half-unit totals before annual and monthly display rounding", () => {
    const totals = breakupTotals(
      ["0.12", "0.95", "0.43"].map((annualAmount) => ({ componentType: "earning", annualAmount })),
    );
    assert.equal(totals?.earnings, 1.5);
    assert.equal(formatAmount(totals?.earnings, "INR"), "₹2");
    assert.equal(formatMonthly("18", "INR"), "₹2");
  });

  it("keeps components paid less often than monthly out of the monthly figures", () => {
    const totals = breakupTotals([
      { componentName: "Basic", componentType: "earning", annualAmount: 600_000 },
      {
        componentName: "Annual bonus",
        componentType: "earning",
        annualAmount: 120_000,
        payFrequency: "yearly",
      },
      {
        componentName: "Retention",
        componentType: "earning",
        annualAmount: 40_000,
        payFrequency: "quarterly",
      },
    ]);
    assert.equal(totals?.earnings, 760_000);
    assert.equal(totals?.monthly.earnings, 50_000);
    assert.deepEqual(
      totals?.periodic.map((p) => [p.componentName, p.payFrequency]),
      [
        ["Annual bonus", "yearly"],
        ["Retention", "quarterly"],
      ],
    );
  });

  it("formats one payout for each frequency", () => {
    assert.equal(formatPayout(240_000, "monthly", "INR"), "₹20,000 a month");
    assert.equal(formatPayout(240_000, "quarterly", "INR"), "₹60,000 a quarter");
    assert.equal(formatPayout(240_000, "half_yearly", "INR"), "₹1,20,000 every 6 months");
    assert.equal(formatPayout(240_000, "yearly", "INR"), "₹2,40,000 a year");
    assert.equal(formatPayout(240_000, undefined, "INR"), "₹20,000 a month");
  });

  it("finds the first of next month, including across a year end", () => {
    assert.equal(firstOfNextMonthIso(new Date(2026, 9, 7)), "2026-11-01");
    assert.equal(firstOfNextMonthIso(new Date(2026, 11, 31)), "2027-01-01");
  });
});

describe("formula presets", () => {
  it("caps PF at the ₹1,800 a month statutory limit and spreads gratuity over the year", () => {
    const formulas = Object.fromEntries(FORMULA_PRESETS.map((p) => [p.id, p.formula]));
    assert.equal(formulas.pf_12_cap_1800, "min(BASIC * 0.12, 21600)");
    assert.equal(formulas.gratuity_15_26, "BASIC * 15 / 26 / 12");
  });
});

it("Professional Tax follows the slab the month's gross falls in", () => {
  const slabs = [
    { upTo: 15_000, amount: 0 },
    { upTo: 20_000, amount: 150 },
    { upTo: null, amount: 200 },
  ];
  assert.deepEqual(
    [15_000, 15_001, 20_000, 20_001].map((gross) => professionalTaxOn(slabs, gross)),
    [0, 150, 150, 200],
  );
});
