import { describe, expect, it } from "vitest";
import { parseImportedPayslipFileName } from "./imported-payslip-filename.js";

describe("parseImportedPayslipFileName", () => {
  it("reads the Razorpay payslip file name", () => {
    expect(parseImportedPayslipFileName("Amitosh Kumar-SSA-Aug 2026-Payslip.pdf")).toEqual({
      employeeNumber: "SSA",
      periodYear: 2026,
      periodMonth: 8,
    });
    expect(parseImportedPayslipFileName("Swati Roy-SSR218-Jul 2026-Payslip.pdf")).toEqual({
      employeeNumber: "SSR218",
      periodYear: 2026,
      periodMonth: 7,
    });
  });

  it("reads a year-month file name", () => {
    expect(parseImportedPayslipFileName("Ikjot Kaur-242SIK-2026-10-Payslip.pdf")).toEqual({
      employeeNumber: "242SIK",
      periodYear: 2026,
      periodMonth: 10,
    });
  });

  it("rejects a file name without an employee code and month", () => {
    expect(parseImportedPayslipFileName("payslip.pdf")).toBeNull();
  });
});
