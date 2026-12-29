import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  changeFormProblem,
  changeRequest,
  emptyChangeForm,
  type ChangeReview,
} from "./employee-type-change";

const person = { designationId: "intern-role" };
const review: ChangeReview = {
  future: false,
  blockers: [],
  before: { type: "Intern", department: "Design", jobTitle: "Design Intern", shift: "Half" },
  after: { type: "Full-Time", department: "Design", jobTitle: "Design Intern", shift: "Full" },
  noticeDays: { before: 15, after: 60 },
  leave: [
    {
      leaveTypeId: "cl",
      name: "Casual",
      balance: "7.00",
      after: "7.00",
      ends: false,
      needsTarget: false,
    },
    {
      leaveTypeId: "ex",
      name: "Exam",
      balance: "6.00",
      after: "0.00",
      ends: true,
      needsTarget: true,
    },
  ],
};
const form = {
  ...emptyChangeForm(person.designationId, "2026-12-29"),
  employmentType: "Full-Time",
  leaveTreatment: "carry" as const,
  leaveTargets: { ex: "cl" },
  reason: " Internship finished ",
};

describe("change employee type form", () => {
  it("picks no leave choice for the admin", () => {
    assert.equal(emptyChangeForm("r", "2026-12-29").leaveTreatment, "");
  });

  it("asks for each missing part", () => {
    assert.equal(changeFormProblem(form, review), null);
    assert.match(changeFormProblem({ ...form, employmentType: "" }, review)!, /employee type/);
    assert.match(changeFormProblem({ ...form, effectiveOn: "" }, review)!, /date/);
    assert.match(changeFormProblem({ ...form, leaveTreatment: "" }, review)!, /leave/);
    assert.match(changeFormProblem({ ...form, reason: "  " }, review)!, /reason/);
  });

  it("asks what happens to a balance that ends, only when it is carried", () => {
    assert.match(changeFormProblem({ ...form, leaveTargets: {} }, review)!, /Exam/);
    assert.equal(changeFormProblem({ ...form, leaveTargets: { ex: "none" } }, review), null);
    const reset = { ...form, leaveTargets: {}, leaveTreatment: "reset" as const };
    assert.equal(changeFormProblem(reset, review), null);
  });

  it("needs no leave choice when leave is not used", () => {
    const none = { ...review, leave: [] };
    assert.equal(changeFormProblem({ ...form, leaveTreatment: "" }, none), null);
  });

  it("sends an unchanged role as null, and only answered leave types", () => {
    assert.deepEqual(changeRequest({ ...form, leaveTargets: { ex: "none", cl: "" } }, person), {
      employmentType: "Full-Time",
      effectiveOn: "2026-12-29",
      designationId: null,
      leaveTreatment: "carry",
      leaveTargets: [{ leaveTypeId: "ex", toLeaveTypeId: null }],
    });
    assert.equal(changeRequest({ ...form, designationId: "new" }, person).designationId, "new");
  });
});
