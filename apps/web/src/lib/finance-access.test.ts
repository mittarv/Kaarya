import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  hasFinanceAccess,
  hasForm16Access,
  hasPayrollAccess,
  hasReimbursementOpsAccess,
  hasSalaryAccess,
  payrollTabs,
} from "./finance-access";

describe("finance access", () => {
  it("stays closed for an employee who only has self-service pay permissions", () => {
    const employee = [
      "attendance.view",
      "attendance.create",
      "leave.view",
      "leave.create",
      "knowledge.view",
      "announcements.view",
      "compensation.self.view",
      "reimbursement.self.view",
      "reimbursement.self.submit",
      "payslip.self.view",
      "people.read",
    ];
    assert.equal(hasFinanceAccess(employee), false);
    assert.equal(hasSalaryAccess(employee), false);
    assert.equal(hasReimbursementOpsAccess(employee), false);
    assert.equal(hasPayrollAccess(employee), false);
  });

  it("opens salary and reimbursement only for the matching permissions", () => {
    assert.equal(hasSalaryAccess(["compensation.view"]), true);
    assert.equal(hasReimbursementOpsAccess(["compensation.view"]), false);
    assert.equal(hasFinanceAccess(["reimbursement.claims.review"]), true);
    assert.equal(hasSalaryAccess(["reimbursement.claims.review"]), false);
  });

  it("opens Form 130 for view or manage, but not for an employee's own copy", () => {
    assert.equal(hasForm16Access(["form16.view"]), true);
    assert.equal(hasForm16Access(["form16.manage"]), true);
    assert.equal(hasForm16Access(["form16.self.view"]), false);
    assert.equal(hasFinanceAccess(["form16.view"]), true);
    assert.equal(hasFinanceAccess(["form16.self.view", "payslip.self.view"]), false);
  });

  it("opens payroll runs for any payroll permission on its own", () => {
    assert.equal(hasPayrollAccess(["payroll.view"]), true);
    assert.equal(hasPayrollAccess(["payroll.export"]), true);
    assert.equal(hasFinanceAccess(["payroll.view"]), true);
    assert.equal(hasSalaryAccess(["payroll.view"]), false);
  });

  it("shows someone who only manages locks the locks, without payroll", () => {
    assert.deepEqual(payrollTabs(["payroll.view"]), ["runs"]);
    assert.deepEqual(payrollTabs(["policies.configure"]), ["locks"]);
    assert.deepEqual(payrollTabs(["payroll.edit"]), ["runs", "locks"]);
    assert.deepEqual(payrollTabs(["payslip.self.view"]), []);
  });
});
