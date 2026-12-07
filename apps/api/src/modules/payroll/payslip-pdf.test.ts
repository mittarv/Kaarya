import { describe, expect, it } from "vitest";
import { formatPdfMoney, pdfText } from "./payslip-pdf.js";

describe("payslip PDF formatting", () => {
  it("keeps accented names and Unicode document titles", () => {
    expect(pdfText("Bhāskar Ōta / परामर्श भुगतान")).toBe("Bhāskar Ōta / परामर्श भुगतान");
  });

  it("normalizes combined text and strips control characters", () => {
    expect(pdfText("Cafe\u0301\tLedger")).toBe("Café Ledger");
    expect(pdfText(null)).toBe("");
  });

  it("formats amounts in the supplied currency", () => {
    expect(formatPdfMoney(123456.5, "INR")).toBe("₹1,23,456.50");
    expect(formatPdfMoney(-123456.5, "USD")).toBe("-$123,456.50");
  });
});
