import { describe, expect, it } from "vitest";
import { formatPayrollMoney, roundPayrollAmount } from "./money-display.js";
import { pdfText, renderPayslipPdf } from "./payslip-pdf.js";
import { amountInWords } from "./amount-in-words.js";
import type { PayslipDetail } from "./serialize-payslip.js";
import { filterPayslipNotes } from "./payslip-notes.js";

describe("payslip PDF formatting", () => {
  it("keeps accented names and Unicode document titles", () => {
    expect(pdfText("Bhāskar Ōta / परामर्श भुगतान")).toBe("Bhāskar Ōta / परामर्श भुगतान");
  });

  it("normalizes combined text and strips control characters", () => {
    expect(pdfText("Cafe\u0301\tLedger")).toBe("Café Ledger");
    expect(pdfText(null)).toBe("");
  });

  it("rounds amounts to whole currency units", () => {
    expect(formatPayrollMoney(123456.49, "INR")).toBe("₹1,23,456");
    expect(formatPayrollMoney(123456.5, "INR")).toBe("₹1,23,457");
    expect(formatPayrollMoney(123456.51, "INR")).toBe("₹1,23,457");
    expect(formatPayrollMoney(-0.49, "USD")).toBe("$0");
    expect(formatPayrollMoney(-123456.5, "USD")).toBe("-$123,457");
    expect(amountInWords(roundPayrollAmount(123456.5), "INR")).toBe(
      "Rupees One Lakh Twenty Three Thousand Four Hundred Fifty Seven Only",
    );
  });
});

describe("payslip PDF layout", () => {
  it.each([
    { count: 8, reimbursement: 0, title: "Payslip" },
    { count: 35, reimbursement: 200, title: "Payment Advice" },
  ])("keeps $title with $count entries on one page", async ({ count, reimbursement, title }) => {
    const slip = {
      documentTitle: title,
      company: { entityName: "Example Entity", name: "Example Payroll Ltd", addressLines: [] },
      period: { label: "December 2026" },
      employee: {
        name: "Alexandra Sample Payroll Employee",
        employeeNumber: "DEMO-001",
        department: "Engineering",
        designation: "Analyst",
        joinedOn: "2026-01-02",
      },
      status: "draft",
      currency: "INR",
      grossEarnings: 30_000,
      totalDeductions: 200,
      reimbursementTotal: reimbursement,
      employerContributions: 0,
      netPay: 29_800 + reimbursement,
      daysInPeriod: 31,
      employedDays: 30,
      paidDays: 29,
      unpaidLeaveDays: 1,
      manualLopDays: 0,
      items: [
        ...Array.from({ length: count }, (_, index) => ({
          label: `Component ${index + 1} with a long name that could wrap around its column`,
          section: "earning",
          amount: 1_000,
        })),
        { label: "Professional Tax", section: "deduction", amount: 200 },
        { label: "Expense claim", section: "reimbursement", amount: reimbursement },
      ],
      identity: {
        bankName: "Example Bank",
        bankAccount: "XXXX1001",
        taxIdentifier: "SAMPLE-ID",
        uan: "DEMO-UAN",
      },
    } as PayslipDetail;
    const pdf = await renderPayslipPdf(slip);
    expect(pdf.toString("latin1").match(/\/Type \/Page\b/g)).toHaveLength(1);
  });
});

describe("deduction notices", () => {
  it("keeps genuine missing deductions and skips a notice when Professional Tax is present", () => {
    const notes = [
      {
        code: "payroll_deduction_failed",
        message: "Professional Tax was not applied: Fixed amount is required.",
      },
      {
        code: "payroll_deduction_failed",
        message: "Tax Deducted at Source was not applied: Fixed amount is required.",
      },
      { code: "other", message: "Another reviewer notice." },
    ];
    expect(filterPayslipNotes(notes, [{ label: "PT", section: "deduction", amount: 200 }])).toEqual(
      notes.slice(1),
    );
    expect(filterPayslipNotes(notes, [{ label: "PT", section: "deduction", amount: 0 }])).toEqual(
      notes,
    );
  });
});
