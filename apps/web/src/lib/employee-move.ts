import type { OffboardBlocker } from "./types";

type Named = { id: string; name: string };

export type MovedTo = { entity: string; effectiveOn: string };

export type EntityMove = {
  id: string;
  userId: string;
  name: string;
  employeeNumber: string | null;
  direction: "in" | "out";
  otherEntity: string;
  effectiveOn: string;
};

/** Waits for its first day. It is not a move yet. */
export type ScheduledMove = Omit<EntityMove, "direction"> & {
  /** What stopped it on the day, until that is fixed. */
  failure: string | null;
};

export type MovablePerson = { userId: string; name: string; employeeNumber: string | null };

export type MoveOptions = {
  entities: Named[];
  /** Employees of this entity the viewer may move. Only without a chosen entity. */
  people: MovablePerson[] | null;
  /** What can be picked in the chosen entity. */
  choices: {
    departments: Named[];
    designations: Array<Named & { departmentId: string | null }>;
    /** With the active shift each type gives there, if it has one. */
    employeeTypes: Array<{ name: string; shift: string | null }>;
    shifts: Named[];
    shiftRequired: boolean;
    leaveTypes: Array<Named & { compOff: boolean }>;
    managers: Named[];
  } | null;
};

export type MoveCheck = {
  canMove: boolean;
  /** The first day is still ahead: the move waits, and the blockers can be fixed until then. */
  future: boolean;
  blockers: OffboardBlocker[];
  fromEntity: Named;
  toEntity: Named;
  effectiveOn: string;
  lastDay: string;
  returning: boolean;
  /** Their employee type here. */
  employmentType: string | null;
  suggestedEmployeeNumber: string;
  /** Their number here, the one they had there before, or the next free one there. */
  employeeNumberFrom: "same" | "earlier" | "next";
  leave: Array<{
    leaveTypeId: string;
    name: string;
    compOff: boolean;
    days: string;
    /** False when they never got days of it, so there is nothing to carry. */
    given: boolean;
    booked: boolean;
    suggestedLeaveTypeId: string | null;
  }>;
};

export type MoveForm = {
  userId: string;
  toOrganizationId: string;
  effectiveOn: string;
  departmentId: string;
  designationId: string;
  /** Null until chosen, so the new entity's type of the same name is used. */
  employmentType: string | null;
  reportsToMembershipId: string;
  /** Empty takes the shift of the employee type. */
  shiftTypeId: string;
  /** Null until edited, so the suggested number is used. */
  employeeNumber: string | null;
  /** The new entity's leave type for each type here. Empty text means do not carry. */
  leave: Record<string, string>;
  leaveMode: "carry" | "reset";
};

export const emptyMoveForm = (userId: string, effectiveOn: string): MoveForm => ({
  userId,
  toOrganizationId: "",
  effectiveOn,
  departmentId: "",
  designationId: "",
  employmentType: null,
  reportsToMembershipId: "",
  shiftTypeId: "",
  employeeNumber: null,
  leave: {},
  leaveMode: "carry",
});

/** Leave types a balance may become there: comp off only as comp off, and the other way round. */
export const leaveTargets = (
  row: Pick<MoveCheck["leave"][number], "compOff">,
  types: NonNullable<MoveOptions["choices"]>["leaveTypes"],
) => types.filter((type) => type.compOff === row.compOff);

export const leaveChoice = (form: MoveForm, row: MoveCheck["leave"][number]) =>
  form.leave[row.leaveTypeId] ?? row.suggestedLeaveTypeId ?? "";

/** Whether the balance goes along. A reset leaves it behind, except comp off, which was earned. */
export const leaveCarries = (form: MoveForm, row: Pick<MoveCheck["leave"][number], "compOff">) =>
  form.leaveMode === "carry" || row.compOff;

/** The leave types that need a choice: after a reset, only comp off and leave already booked. */
export const leaveToMatch = (form: MoveForm, check: MoveCheck) =>
  check.leave.filter(
    (row) => form.leaveMode === "carry" || row.booked || (row.compOff && row.given),
  );

export const leaveDays = (row: Pick<MoveCheck["leave"][number], "days">) =>
  `${Number(row.days)} ${Math.abs(Number(row.days)) === 1 ? "day" : "days"}`;

/** The new entity's employee type: the one chosen, or the one named like their type here. */
export const moveEmployeeType = (
  form: MoveForm,
  check: MoveCheck | null,
  choices: MoveOptions["choices"],
) => {
  const wanted = (form.employmentType ?? check?.employmentType)?.trim().toLowerCase();
  return choices?.employeeTypes.find((type) => type.name.trim().toLowerCase() === wanted) ?? null;
};

/** What stops the form from going on, or null. The server checks everything again. */
export const moveFormProblem = (
  form: MoveForm,
  check: MoveCheck | null,
  choices: MoveOptions["choices"],
): string | null => {
  if (!form.userId) return "Choose who is moving.";
  if (!form.toOrganizationId) return "Choose the new entity.";
  if (!form.effectiveOn) return "Enter their first day in the new entity.";
  if (!form.departmentId) return "Select a department.";
  if (!form.designationId) return "Select a job title.";
  const type = moveEmployeeType(form, check, choices);
  if (!type) {
    return choices && !choices.employeeTypes.length
      ? "The new entity has no employee types. Add them there first."
      : "Select an employee type.";
  }
  if (!form.shiftTypeId && !type.shift && choices?.shiftRequired) {
    return `${type.name} has no shift there. Select a shift.`;
  }
  const unmatched = check?.leave.find((row) => row.booked && !leaveChoice(form, row));
  if (unmatched) {
    return `They have ${unmatched.name} booked after the move. Choose a leave type for it.`;
  }
  return null;
};

export const moveRequest = (form: MoveForm, check: MoveCheck, choices: MoveOptions["choices"]) => ({
  toOrganizationId: form.toOrganizationId,
  effectiveOn: form.effectiveOn,
  departmentId: form.departmentId,
  designationId: form.designationId,
  employmentType: moveEmployeeType(form, check, choices)?.name ?? "",
  reportsToMembershipId: form.reportsToMembershipId || null,
  shiftTypeId: form.shiftTypeId || null,
  // A suggested number may be taken by then, so a future move picks one again that day.
  employeeNumber:
    form.employeeNumber === null && check.future
      ? null
      : (form.employeeNumber ?? check.suggestedEmployeeNumber).trim() || null,
  leaveMode: form.leaveMode,
  leave: check.leave.map((row) => ({
    leaveTypeId: row.leaveTypeId,
    toLeaveTypeId: leaveChoice(form, row) || null,
  })),
});

const APPROVALS = "Open approvals";
const BLOCKER_LINKS: Record<string, { section: string; label: string }> = {
  direct_reports: { section: "people", label: "Open employees" },
  department_head: { section: "structure", label: "Open entity structure" },
  sole_admin: { section: "access", label: "Open access" },
  access_manager: { section: "access", label: "Open access" },
  move_scheduled: { section: "people?tab=move", label: "Open moves" },
  exit_case: { section: "people?tab=exit", label: "Open exit cases" },
  settled_payslip: { section: "payroll-runs", label: "Open payroll" },
  locked_period: { section: "payroll-locks", label: "Open payroll locks" },
  unpaid_claims: { section: "payroll-runs", label: "Open payroll" },
  arrears: { section: "payroll-runs", label: "Open payroll" },
  pending_claims: { section: "approvals?pane=reimbursements", label: APPROVALS },
  pending_leave: { section: "approvals?pane=leave", label: APPROVALS },
  pending_comp_off: { section: "approvals?pane=comp-off", label: APPROVALS },
  pending_attendance: { section: "approvals?pane=regularization", label: APPROVALS },
  pending_requests: { section: "approvals?pane=service-requests", label: APPROVALS },
  pending_profile: { section: "approvals?pane=profile-changes", label: APPROVALS },
  pending_documents: { section: "approvals?pane=documents", label: APPROVALS },
};

/** Where a blocker is fixed. Null for the move date, and for what is fixed in the other entity. */
export const blockerLink = (id: string) => BLOCKER_LINKS[id] ?? null;
