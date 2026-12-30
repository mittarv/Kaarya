export const LEAVE_SOURCE_LEAVE_REQUEST = "leave_request";
export const LEAVE_SOURCE_ADJUSTMENT = "leave_adjustment";
export const LEAVE_SOURCE_OPENING = "leave_type_opening";
/** Days carried in or out when someone moves to another entity. */
export const LEAVE_SOURCE_MOVE = "employee_move";
/** A balance set when someone's employee type changed. */
export const LEAVE_SOURCE_TYPE_CHANGE = "employment_change";

export const LEAVE_MESSAGES = {
  fieldsInvalid: "Check the highlighted fields and try again.",
  leaveTypeRequired: "Leave type is required.",
  reasonRequired: "Reason is required.",
  leaveTypeInactive: "This leave type is inactive and cannot be requested.",
  membershipRequired: "Membership is required.",
  membershipInactive: "Leave cannot be requested for an inactive or terminated employee.",
  datesRequired: "Start and end dates are required.",
  dateInvalid: "Use dates in YYYY-MM-DD format.",
  endBeforeStart: "End date must be on or after the start date.",
  pastDate: "Leave can only be requested for today or a future date.",
  recordedNote: "Recorded by HR on the employee's behalf.",
  recordFailedNote: "Recording was not completed.",
  recordForSelf: "Record leave for another employee. Apply for your own leave from My Space.",
  halfDayInvalid: "Half-day must be am or pm.",
  halfDayNotAllowed: "Half-day leave is not allowed for this leave type.",
  overlap: "This leave overlaps an existing request.",
  payrollLocked: "These dates fall in a locked payroll period.",
  insufficientBalance: "Insufficient leave balance for this request.",
  insufficientCompOff:
    "Not enough comp-off balance. Request comp off for a day you worked and wait for approval first.",
  requestNotFound: "Leave request not found.",
  notPending: "Only pending requests can be approved or rejected.",
  notCancellable: "This request cannot be cancelled.",
  dateNotOnLeave: "There is no leave to cancel on that date.",
  ownDateCancel: "Ask HR or your manager to cancel a date of your own leave.",
  notCancellableStarted:
    "Leave cannot be withdrawn on or after its start date. Ask HR if you need a correction.",
  notCancellableAutoApproval: "Leave cannot be withdrawn while auto-approval is on.",
  amountRequired: "Adjustment amount is required.",
  amountZero: "Enter an amount other than 0.",
  beforeJoining: "Leave cannot start before the employee's joining date.",
  noteRequired: "A note is required for balance adjustments.",
  rejectNoteRequired: "A reason is required when rejecting leave.",
  selfDecisionForbidden: "You cannot approve or reject your own leave request.",
  carryForwardExceedsAllowance: "Max carry forward cannot exceed the annual allowance.",
} as const;

export const adjustFloorMessage = (maxRemovable: string) =>
  `You can remove at most ${Number(maxRemovable)} days (available balance).`;

export const HALF_DAY_VALUES = ["am", "pm"] as const;
export type HalfDayValue = (typeof HALF_DAY_VALUES)[number];

export const ACTIVE_EMPLOYMENT_STATUSES = new Set(["active", "on_leave"]);
