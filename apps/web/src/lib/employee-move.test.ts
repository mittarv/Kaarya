import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  blockerLink,
  emptyMoveForm,
  leaveCarries,
  leaveTargets,
  leaveToMatch,
  moveFormProblem,
  moveRequest,
  type MoveCheck,
  type MoveOptions,
} from "./employee-move";

const row = (id: string, extra: Partial<MoveCheck["leave"][number]> = {}) => ({
  leaveTypeId: id,
  name: `${id} leave`,
  compOff: false,
  days: "4.50",
  given: true,
  booked: false,
  suggestedLeaveTypeId: null,
  ...extra,
});
const check: MoveCheck = {
  canMove: true,
  future: false,
  blockers: [],
  fromEntity: { id: "a", name: "A" },
  toEntity: { id: "b", name: "B" },
  effectiveOn: "2026-06-01",
  lastDay: "2026-05-31",
  returning: false,
  employmentType: "Intern",
  suggestedEmployeeNumber: "EMP-0042",
  employeeNumberFrom: "same",
  leave: [row("casual", { suggestedLeaveTypeId: "b-casual" }), row("study")],
};
const choices: NonNullable<MoveOptions["choices"]> = {
  departments: [],
  designations: [],
  employeeTypes: [
    { name: "intern", shift: "Half" },
    { name: "Contract", shift: null },
  ],
  shifts: [],
  shiftRequired: true,
  leaveTypes: [],
  managers: [],
};
const form = {
  ...emptyMoveForm("u1", "2026-06-01"),
  toOrganizationId: "b",
  departmentId: "d",
  designationId: "t",
};

describe("moving an employee", () => {
  it("asks for the required details one at a time", () => {
    assert.equal(moveFormProblem(emptyMoveForm("", ""), null, choices), "Choose who is moving.");
    assert.equal(moveFormProblem(emptyMoveForm("u1", ""), null, choices), "Choose the new entity.");
    assert.equal(
      moveFormProblem({ ...form, designationId: "" }, null, choices),
      "Select a job title.",
    );
    assert.equal(moveFormProblem(form, check, choices), null);
  });

  it("takes the type of the same name there, and asks when it cannot work", () => {
    assert.equal(moveRequest(form, check, choices).employmentType, "intern");
    const problem = (patch: object, options = choices, now = check) =>
      moveFormProblem({ ...form, ...patch }, now, options);
    assert.equal(
      problem({}, choices, { ...check, employmentType: "Trainee" }),
      "Select an employee type.",
    );
    assert.match(problem({ employmentType: "Contract" }) ?? "", /Contract has no shift/);
    assert.equal(problem({ employmentType: "Contract", shiftTypeId: "s" }), null);
    assert.equal(
      problem({ employmentType: "Contract" }, { ...choices, shiftRequired: false }),
      null,
    );
    assert.match(problem({}, { ...choices, employeeTypes: [] }) ?? "", /has no employee types/);
  });

  it("needs a leave type when leave is booked after the move", () => {
    const booked = { ...check, leave: [row("study", { booked: true })] };
    assert.match(moveFormProblem(form, booked, choices) ?? "", /study leave booked/);
    assert.equal(moveFormProblem({ ...form, leave: { study: "b-x" } }, booked, choices), null);
  });

  it("sends the suggestions unless they were changed", () => {
    const sent = moveRequest(form, check, choices);
    assert.equal(sent.employeeNumber, "EMP-0042");
    assert.equal(sent.reportsToMembershipId, null);
    assert.deepEqual(sent.leave, [
      { leaveTypeId: "casual", toLeaveTypeId: "b-casual" },
      { leaveTypeId: "study", toLeaveTypeId: null },
    ]);
    const changed = moveRequest(
      { ...form, employeeNumber: " X1 ", leave: { casual: "" } },
      check,
      choices,
    );
    assert.equal(changed.employeeNumber, "X1");
    assert.equal(changed.leave[0]?.toLeaveTypeId, null);
  });

  it("leaves an untouched number open for a future move, and sends one that was typed", () => {
    for (const employeeNumberFrom of ["same", "earlier", "next"] as const) {
      const later: MoveCheck = { ...check, future: true, employeeNumberFrom };
      assert.equal(moveRequest(form, later, choices).employeeNumber, null);
      assert.equal(
        moveRequest({ ...form, employeeNumber: "EMP-0042" }, later, choices).employeeNumber,
        "EMP-0042",
      );
    }
  });

  it("asks only about comp off and booked leave on a reset", () => {
    const leave = [
      row("casual"),
      row("booked", { booked: true }),
      row("comp", { compOff: true }),
      row("no-comp", { compOff: true, given: false }),
    ];
    const ids = (leaveMode: "carry" | "reset") =>
      leaveToMatch({ ...form, leaveMode }, { ...check, leave }).map((item) => item.leaveTypeId);
    assert.deepEqual(ids("carry"), ["casual", "booked", "comp", "no-comp"]);
    assert.deepEqual(ids("reset"), ["booked", "comp"]);
    const reset = { ...form, leaveMode: "reset" as const };
    assert.deepEqual(
      leave.map((item) => leaveCarries(reset, item)),
      [false, false, true, true],
    );
    assert.equal(moveRequest(reset, check, choices).leaveMode, "reset");
    assert.equal(moveRequest(form, check, choices).leaveMode, "carry");
  });

  it("matches comp off only with comp off", () => {
    const types = [
      { id: "1", name: "Casual", compOff: false },
      { id: "2", name: "Comp off", compOff: true },
    ];
    assert.deepEqual(
      leaveTargets({ compOff: true }, types).map((type) => type.id),
      ["2"],
    );
  });

  it("links only to what can be fixed here", () => {
    assert.equal(blockerLink("pending_leave")?.section, "approvals?pane=leave");
    assert.equal(blockerLink("move_date"), null);
    assert.equal(blockerLink("already_in_entity"), null);
  });
});
