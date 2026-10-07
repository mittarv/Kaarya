import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  amountInWords,
  breakupTotals,
  describeRule,
  firstOfNextMonthIso,
  formatAmount,
  formatMonthly,
  formatPlainNumber,
} from "./salary-structure";

describe("salary-structure helpers", () => {
  it("describes amounts in lakh and crore for INR", () => {
    assert.equal(amountInWords(800_000, "INR"), "8 lakh");
    assert.equal(amountInWords(1_250_000, "INR"), "12.5 lakh");
    assert.equal(amountInWords(25_000_000, "INR"), "2.5 crore");
    assert.equal(amountInWords(75_000, "INR"), "75 thousand");
    assert.equal(amountInWords(999, "INR"), "");
  });

  it("describes other currencies in thousands and millions", () => {
    assert.equal(amountInWords(1_500_000, "USD"), "1.5 million");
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
      "Whatever is left of CTC",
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
    });
    assert.equal(breakupTotals([{ componentType: "earning", annualAmount: "••••" }]), null);
  });

  it("finds the first of next month, including across a year end", () => {
    assert.equal(firstOfNextMonthIso(new Date(2026, 9, 7)), "2026-11-01");
    assert.equal(firstOfNextMonthIso(new Date(2026, 11, 31)), "2027-01-01");
  });
});
