import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  blockerLink,
  emptyMoveForm,
  leaveTargets,
  moveFormProblem,
  moveRequest,
  type MoveCheck,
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
  suggestedEmployeeNumber: "EMP-0042",
  employeeNumberFrom: "same",
  leave: [row("casual", { suggestedLeaveTypeId: "b-casual" }), row("study")],
};
const form = {
  ...emptyMoveForm("u1", "2026-06-01"),
  toOrganizationId: "b",
  departmentId: "d",
  designationId: "t",
};

describe("moving an employee", () => {
  it("asks for the required details one at a time", () => {
    assert.equal(moveFormProblem(emptyMoveForm("", ""), null), "Choose who is moving.");
    assert.equal(moveFormProblem(emptyMoveForm("u1", ""), null), "Choose the new entity.");
    assert.equal(moveFormProblem({ ...form, designationId: "" }, null), "Select a job title.");
    assert.equal(moveFormProblem(form, check), null);
  });

  it("needs a leave type when leave is booked after the move", () => {
    const booked = { ...check, leave: [row("study", { booked: true })] };
    assert.match(moveFormProblem(form, booked) ?? "", /study leave booked/);
    assert.equal(moveFormProblem({ ...form, leave: { study: "b-x" } }, booked), null);
  });

  it("sends the suggestions unless they were changed", () => {
    const sent = moveRequest(form, check);
    assert.equal(sent.employeeNumber, "EMP-0042");
    assert.equal(sent.reportsToMembershipId, null);
    assert.deepEqual(sent.leave, [
      { leaveTypeId: "casual", toLeaveTypeId: "b-casual" },
      { leaveTypeId: "study", toLeaveTypeId: null },
    ]);
    const changed = moveRequest({ ...form, employeeNumber: " X1 ", leave: { casual: "" } }, check);
    assert.equal(changed.employeeNumber, "X1");
    assert.equal(changed.leave[0]?.toLeaveTypeId, null);
  });

  it("keeps their number for a future move, and leaves only a next free one open", () => {
    const later: MoveCheck = { ...check, future: true, employeeNumberFrom: "next" };
    assert.equal(
      moveRequest(form, { ...later, employeeNumberFrom: "same" }).employeeNumber,
      "EMP-0042",
    );
    assert.equal(
      moveRequest(form, { ...later, employeeNumberFrom: "earlier" }).employeeNumber,
      "EMP-0042",
    );
    assert.equal(moveRequest(form, later).employeeNumber, null);
    assert.equal(moveRequest({ ...form, employeeNumber: "X1" }, later).employeeNumber, "X1");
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
