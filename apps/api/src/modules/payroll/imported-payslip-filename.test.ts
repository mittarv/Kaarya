import { describe, expect, it } from "vitest";
import { parseImportedPayslipFileName } from "./imported-payslip-filename.js";

describe("parseImportedPayslipFileName", () => {
  it("reads the Razorpay payslip file name", () => {
    expect(parseImportedPayslipFileName("Amitosh Kumar-SSA-Aug 2026-Payslip.pdf")).toEqual({
      employeeCodes: ["Amitosh Kumar-SSA", "SSA"],
      periodYear: 2026,
      periodMonth: 8,
    });
    expect(parseImportedPayslipFileName("Swati Roy-SSR218-Jul 2026-Payslip.pdf")).toEqual({
      employeeCodes: ["Swati Roy-SSR218", "SSR218"],
      periodYear: 2026,
      periodMonth: 7,
    });
  });

  it("reads a year-month file name", () => {
    expect(parseImportedPayslipFileName("Ikjot Kaur-242SIK-2026-10-Payslip.pdf")).toEqual({
      employeeCodes: ["Ikjot Kaur-242SIK", "242SIK"],
      periodYear: 2026,
      periodMonth: 10,
    });
  });

  it("offers the full code first when the code has a hyphen", () => {
    expect(parseImportedPayslipFileName("Employee-DEMO-01-Aug 2026-Payslip.pdf")).toEqual({
      employeeCodes: ["Employee-DEMO-01", "DEMO-01", "01"],
      periodYear: 2026,
      periodMonth: 8,
    });
  });

  it("rejects a file name without an employee code and month", () => {
    expect(parseImportedPayslipFileName("payslip.pdf")).toBeNull();
  });
});
