import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { hasFinanceAccess, hasReimbursementOpsAccess, hasSalaryAccess } from "./finance-access";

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
      "people.read",
    ];
    assert.equal(hasFinanceAccess(employee), false);
    assert.equal(hasSalaryAccess(employee), false);
    assert.equal(hasReimbursementOpsAccess(employee), false);
  });

  it("opens salary and reimbursement only for the matching permissions", () => {
    assert.equal(hasSalaryAccess(["compensation.view"]), true);
    assert.equal(hasReimbursementOpsAccess(["compensation.view"]), false);
    assert.equal(hasFinanceAccess(["reimbursement.claims.review"]), true);
    assert.equal(hasSalaryAccess(["reimbursement.claims.review"]), false);
  });
});
